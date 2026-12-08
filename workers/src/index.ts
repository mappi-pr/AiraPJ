import { Hono } from 'hono';
import {
  verifyGoogleToken,
  verifySimpleAuthPassword,
  simpleAuthAdminUser,
  getUserRole,
  type Env,
  type AuthenticatedUser,
} from './auth';
import backgrounds from './routes/backgrounds';
import backgroundUpload from './routes/background-upload';
import { PART_CONFIGS, createPartCrudApp, createPartUploadApp } from './routes/parts';
import navigationButtons from './routes/navigation-buttons';
import generationHistory from './routes/generation-history';
import favorites from './routes/favorites';
import gameMasters from './routes/game-masters';
import { serveUpload } from './routes/uploads';

type Vars = { Bindings: Env; Variables: { user: AuthenticatedUser } };

const app = new Hono<Vars>();

// POST /api/auth/verify — 現行 api/routes/auth.ts と同じ応答形式
app.post('/api/auth/verify', async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as { token?: string };
    const token = body.token;
    if (!token) return c.json({ error: 'Token is required' }, 400);

    // 簡易認証モード（auth.ts のセクション参照）: SIMPLE_AUTH_MODE="true" のときだけ、
    // 管理者パスワードを system_admin として扱う。無効時は従来どおり Google 検証のみ。
    if (await verifySimpleAuthPassword(c.env, token)) {
      const user = simpleAuthAdminUser();
      return c.json({
        email: user.email,
        name: user.name,
        picture: undefined,
        role: user.role,
        isSystemAdmin: true,
        isGameMaster: false,
        isAdmin: true,
      });
    }

    const payload = await verifyGoogleToken(c.env, token);
    if (!payload || !payload.email) return c.json({ error: 'Invalid token' }, 401);

    const role = await getUserRole(c.env, payload.email);
    return c.json({
      email: payload.email,
      name: payload.name,
      picture: payload.picture,
      role,
      isSystemAdmin: role === 'system_admin',
      isGameMaster: role === 'game_master',
      isAdmin: role === 'system_admin' || role === 'game_master',
    });
  } catch (error) {
    console.error('Auth verify error:', error);
    return c.json({ error: 'Internal server error' }, 500);
  }
});

app.route('/api/background', backgrounds);
app.route('/api/background', backgroundUpload);

// パーツ系5種別（face / front-hair / back-hair / costume / sticker）は背景と同型の
// ファクトリから生成してマウントする
for (const config of PART_CONFIGS) {
  app.route(config.path, createPartCrudApp(config));
  app.route(config.path, createPartUploadApp(config));
}

app.route('/api/navigation-buttons', navigationButtons);
app.route('/api/generation-history', generationHistory);
app.route('/api/favorite', favorites);
app.route('/api/game-masters', gameMasters);

// GET /uploads/* — R2 から画像を配信（現行 express.static 相当、assetPath 互換の要）
app.get('/uploads/*', serveUpload);

export default app;
