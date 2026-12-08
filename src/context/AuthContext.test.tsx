import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from './AuthContext';
import { useAuth } from './AuthContextOnly';
import ProtectedRoute from '../components/ProtectedRoute';

const adminUser = {
  email: 'root@example.com',
  role: 'system_admin',
  isSystemAdmin: true,
  isGameMaster: false,
  isAdmin: true,
};

function renderSettingsRoute() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route
            path="/settings"
            element={
              <ProtectedRoute requireAdmin>
                <div>settings-content</div>
              </ProtectedRoute>
            }
          />
          <Route path="/title" element={<div>title-content</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );
}

describe('AuthProvider session restore (#146)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('restores the saved session synchronously so ProtectedRoute does not redirect on first render', () => {
    localStorage.setItem('authToken', 'saved-token');
    localStorage.setItem('authUser', JSON.stringify(adminUser));

    renderSettingsRoute();

    expect(screen.getByText('settings-content')).toBeTruthy();
    expect(screen.queryByText('title-content')).toBeNull();
  });

  it('redirects to /title when there is no saved session', () => {
    renderSettingsRoute();

    expect(screen.getByText('title-content')).toBeTruthy();
    expect(screen.queryByText('settings-content')).toBeNull();
  });

  it('treats a corrupted saved session as logged out', () => {
    localStorage.setItem('authToken', 'saved-token');
    localStorage.setItem('authUser', '{invalid json');

    renderSettingsRoute();

    expect(screen.getByText('title-content')).toBeTruthy();
    expect(screen.queryByText('settings-content')).toBeNull();
  });
});

// パスワードログインは login() にパスワードをそのまま渡し、
// /api/auth/verify で検証する（簡易認証モード用フロントUIの土台）
function LoginProbe({ credential }: { credential: string }) {
  const { user, token, login } = useAuth();
  return (
    <div>
      <button
        onClick={() => {
          login(credential).catch(() => {
            // 失敗時は未ログインのまま（アサーション側で確認する）
          });
        }}
      >
        do-login
      </button>
      <div>{user ? user.email : 'no-user'}</div>
      <div>{token ?? 'no-token'}</div>
    </div>
  );
}

describe('AuthProvider login with admin password', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('logs in when /api/auth/verify accepts the password as a token', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => adminUser,
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <LoginProbe credential="the-admin-password" />
      </AuthProvider>
    );

    fireEvent.click(screen.getByText('do-login'));

    await waitFor(() => {
      expect(screen.getByText('root@example.com')).toBeTruthy();
    });
    expect(screen.getByText('the-admin-password')).toBeTruthy();
    expect(localStorage.getItem('authToken')).toBe('the-admin-password');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/verify',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ token: 'the-admin-password' }),
      })
    );
  });

  it('stays logged out when /api/auth/verify rejects the password', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Invalid token' }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <LoginProbe credential="wrong-password" />
      </AuthProvider>
    );

    fireEvent.click(screen.getByText('do-login'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });
    expect(screen.getByText('no-user')).toBeTruthy();
    expect(screen.getByText('no-token')).toBeTruthy();
    expect(localStorage.getItem('authToken')).toBeNull();
    expect(localStorage.getItem('authUser')).toBeNull();
  });
});
