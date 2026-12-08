// 現行 api/middleware/auth.ts の Workers 版スパイク。
// google-auth-library は Workers で使えないため、汎用 JWT ライブラリ jose で
// Google の JWKS を使って RS256 署名を検証する方式に置き換える（案A、2026-11-24 採用決定）。
// GOOGLE_JWKS_URL はテスト時に差し替え可能にするための環境変数（既定は Google の実 URL）。

import { createRemoteJWKSet, jwtVerify } from 'jose';

export interface Env {
  DB: D1Database;
  UPLOADS: R2Bucket;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_JWKS_URL?: string;
  SYSTEM_ADMIN_EMAILS?: string;
  ADMIN_ENABLED?: string;
  // 簡易認証モード（下記セクション参照）。パスワードは wrangler secret で登録し、
  // wrangler.toml の [vars] やコードには書かない。
  SIMPLE_AUTH_MODE?: string;
  SIMPLE_AUTH_ADMIN_PASSWORD?: string;
}

export interface GooglePayload {
  email?: string;
  name?: string;
  picture?: string;
  [key: string]: unknown;
}

export interface AuthenticatedUser {
  email: string;
  name?: string;
  picture?: string;
  role: 'system_admin' | 'game_master' | 'user';
}

const DEFAULT_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

// RemoteJWKSet は内部で JWKS をキャッシュし、未知の kid では再取得する。
// URL が変わった場合（テスト差し替え等）だけ作り直す。
let remoteJwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let remoteJwksUrl: string | null = null;

function getRemoteJwks(env: Env): ReturnType<typeof createRemoteJWKSet> {
  const url = env.GOOGLE_JWKS_URL || DEFAULT_JWKS_URL;
  if (!remoteJwks || remoteJwksUrl !== url) {
    remoteJwks = createRemoteJWKSet(new URL(url));
    remoteJwksUrl = url;
  }
  return remoteJwks;
}

// Google ID トークンを検証し、ペイロードを取得（現行 verifyGoogleToken 相当）
// チェック項目は google-auth-library の verifyIdToken と同一：署名（RS256 のみ）、aud、iss、exp（必須）
export async function verifyGoogleToken(env: Env, token: string): Promise<GooglePayload | null> {
  try {
    const { payload } = await jwtVerify(token, getRemoteJwks(env), {
      algorithms: ['RS256'],
      audience: env.GOOGLE_CLIENT_ID,
      issuer: ['accounts.google.com', 'https://accounts.google.com'],
      requiredClaims: ['exp'],
    });
    return payload as GooglePayload;
  } catch (error) {
    console.error('Token verification error:', error);
    return null;
  }
}

// システム管理者判定（登録側・照合側とも小文字化。現行仕様 #148 と同じ）
export function isSystemAdmin(env: Env, email: string | undefined): boolean {
  if (!email) return false;
  const list = (env.SYSTEM_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0);
  return list.includes(email.toLowerCase());
}

// ゲームマスター判定（DB 照合、LOWER(email) で大小文字を区別しない。現行仕様と同じ）
export async function isGameMaster(env: Env, email: string | undefined): Promise<boolean> {
  if (!email) return false;
  try {
    const row = await env.DB.prepare('SELECT id FROM game_masters WHERE LOWER(email) = ? LIMIT 1')
      .bind(email.toLowerCase())
      .first();
    return row !== null;
  } catch (error) {
    console.error('Error checking game master status:', error);
    return false;
  }
}

export async function getUserRole(
  env: Env,
  email: string | undefined
): Promise<'system_admin' | 'game_master' | 'user'> {
  if (!email) return 'user';
  if (isSystemAdmin(env, email)) return 'system_admin';
  if (await isGameMaster(env, email)) return 'game_master';
  return 'user';
}

// ---- 簡易認証モード（簡易管理者アクセス） ----
// Google 認証の設定（OAuth クライアント作成など）がライトユーザーには重いため、
// SIMPLE_AUTH_MODE="true" のときだけ、Bearer トークンとして管理者パスワード
// （SIMPLE_AUTH_ADMIN_PASSWORD、wrangler secret で登録）を提示すれば
// system_admin として扱う簡易経路を用意する。
//
// 【前提・注意】簡易認証モードは「本番で一般開放するときに機能制御をクローズする前提」
// のモードであり、一般開放向けではない。一般開放時は SIMPLE_AUTH_MODE を無効化し
// （未設定または "false"）、管理系機能は Google 認証でのみ開くこと。
// SIMPLE_AUTH_MODE が "true" でない限りこの経路は一切働かず、従来どおり Google 認証が必須。
export const SIMPLE_AUTH_ADMIN_EMAIL = 'simple-admin@localhost';

export function isSimpleAuthModeEnabled(env: Env): boolean {
  return env.SIMPLE_AUTH_MODE === 'true';
}

// 文字列同士を SHA-256 ダイジェスト経由で定数時間比較する（タイミング攻撃対策）
async function timingSafeEqualString(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  const viewA = new Uint8Array(digestA);
  const viewB = new Uint8Array(digestB);
  let diff = 0;
  for (let i = 0; i < viewA.length; i++) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0;
}

// 簡易認証モード有効かつパスワードが一致したら true。
// パスワード未登録（secret 未設定）の場合は簡易認証モードでも常に false（フェイルクローズ）。
export async function verifySimpleAuthPassword(env: Env, token: string): Promise<boolean> {
  if (!isSimpleAuthModeEnabled(env)) return false;
  const password = env.SIMPLE_AUTH_ADMIN_PASSWORD;
  if (!password || !token) return false;
  return timingSafeEqualString(token, password);
}

// 簡易認証モードで認証された管理者のユーザー表現（requireAdmin / requireSystemAdmin を
// 従来どおり通過させるため role は system_admin とする）
export function simpleAuthAdminUser(): AuthenticatedUser {
  return { email: SIMPLE_AUTH_ADMIN_EMAIL, name: 'Simple Auth Admin', role: 'system_admin' };
}
