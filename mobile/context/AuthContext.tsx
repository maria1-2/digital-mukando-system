/**
 * AuthContext.tsx
 *
 * Provides authentication state and JWT token management for the entire app.
 *
 * Key responsibilities:
 *   1. Discover the correct Django API base URL at runtime (dev LAN vs production).
 *   2. Persist JWT access + refresh tokens in AsyncStorage across app restarts.
 *   3. Automatically refresh an expired access token (401 response) and retry
 *      the original request transparently.
 *   4. Expose login / logout / register / forgotPassword / resetPassword /
 *      changePassword action functions to all screens.
 *   5. Expose authenticatedRequest() so GroupContext and other callers can make
 *      API calls without worrying about token management.
 *
 * JWT flow:
 *   Access token  — short-lived (~5 min Django default); sent in Authorization header.
 *   Refresh token — long-lived; used once to obtain a new access token when 401 received.
 *   Both are stored in AsyncStorage and hydrated on app launch by loadAuthState().
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import React, { createContext, useContext, useEffect, useState } from "react";

export type UserRole = "member" | "admin";
export type UserStatus = "active" | "suspended";

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  status: UserStatus;
  nationalId: string;
  joinDate: string;
  profilePicture?: string;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<{ success: boolean; message: string }>;
  logout: () => Promise<void>;
  register: (data: RegisterData) => Promise<{ success: boolean; message: string }>;
  forgotPassword: (email: string) => Promise<{ success: boolean; message: string }>;
  resetPassword: (email: string, otp: string, password: string) => Promise<{ success: boolean; message: string }>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<{ success: boolean; message: string }>;
  authenticatedRequest: (path: string, options?: ApiRequestOptions) => Promise<Response>;
  getApiBaseUrl: () => string;
  getAccessToken: () => Promise<string | null>;
}

interface RegisterData {
  name: string;
  email: string;
  phone: string;
  password: string;
  nationalId: string;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// ── Storage key constants ────────────────────────────────────────────────────
// Named constants prevent key typos and make it easy to wipe auth state atomically.
const AUTH_TOKENS_STORAGE_KEY = "mukando_auth_tokens";
const AUTH_USER_STORAGE_KEY = "mukando_user";

// Global request timeout (20 s). Overridable per-call via options.timeoutMs.
// 20 s is long enough for a slow mobile network without freezing the UI forever.
const DEFAULT_REQUEST_TIMEOUT_MS = 20000;

type ApiRequestOptions = RequestInit & {
  timeoutMs?: number;
};

/**
 * normalizeApiBaseUrl
 *
 * Sanitises a raw URL string before using it as an API base URL.
 * Guards against three common misconfiguration issues:
 *
 * 1. Malformed scheme (e.g. "http//" instead of "http://") caused by env var
 *    escaping in some CI pipelines — fixed by regex replace.
 * 2. Trailing slashes — stripped so path concatenation (`${base}${path}`)
 *    doesn't produce double slashes in the final URL.
 * 3. Expo Metro devserver port 8081 — Expo Go runs on port 8081; an accidental
 *    EXPO_PUBLIC_API_URL=http://host:8081 would hit the Metro bundler, not Django.
 *    We reject these URLs to prevent confusing "Unexpected token '<'" JSON errors.
 *
 * Returns null if the value is falsy, unparseable, or should be ignored.
 */
function normalizeApiBaseUrl(value?: string | null) {
  if (!value) {
    return null;
  }

  const normalized = value
    .replace(/^http\/\//i, "http://")
    .replace(/^https\/\//i, "https://")
    .replace(/\/+$/g, "");

  try {
    const parsedUrl = new URL(normalized);
    if (parsedUrl.port === "8081" || parsedUrl.hostname === "localhost:8081") {
      return null;
    }
    return normalized;
  } catch {
    return null;
  }
}

/**
 * resolveHostApiBaseUrl
 *
 * Auto-detects the Django API URL from the Expo Metro hostUri at runtime.
 *
 * When running Expo Go on a physical device over LAN, Constants.expoConfig.hostUri
 * is set to "{LAN_IP}:{metro_port}" (e.g. "192.168.1.42:8081").
 * We extract just the IP part and construct "http://{IP}:8000/api" — matching
 * the Django dev server that must be running on the same machine.
 *
 * This means developers never need to hardcode their LAN IP; as long as both
 * Django and Expo start on the same machine, the app finds the API automatically.
 *
 * Returns null if hostUri is missing or doesn't contain a colon separator.
 */
function resolveHostApiBaseUrl() {
  const hostUri = Constants.expoConfig?.hostUri || Constants.manifest2?.extra?.expoClient?.hostUri;
  if (typeof hostUri !== "string" || !hostUri.includes(":")) {
    return null;
  }
  const host = hostUri.split(":")[0];
  return host ? `http://${host}:8000/api` : null;
}

/**
 * resolveApiBaseUrlCandidates
 *
 * Builds an ordered list of API base URLs to attempt for every request.
 *
 * Priority order (DEV mode):
 *   1. Auto-detected LAN host URL (from Expo Metro hostUri) — highest priority
 *      because it reflects the actual current machine IP without manual config.
 *   2. EXPO_PUBLIC_API_URL env var — used as a manual override or for production.
 *
 * Priority order (PRODUCTION / EAS build):
 *   1. EXPO_PUBLIC_API_URL — must be set at build time for production APKs.
 *   2. Detected host URL — fallback in case env var was omitted.
 *
 * Returns an array of unique URL strings (preserving priority order).
 * apiRequestWithFallbacks() tries them in order until one succeeds.
 */
function resolveApiBaseUrlCandidates() {
  const candidates = new Set<string>();
  const envBaseUrl = normalizeApiBaseUrl(process.env.EXPO_PUBLIC_API_URL?.trim());
  const hostBaseUrl = resolveHostApiBaseUrl();

  if (__DEV__) {
    if (hostBaseUrl) {
      candidates.add(hostBaseUrl);
    }
    if (envBaseUrl) {
      candidates.add(envBaseUrl);
    }
  } else if (envBaseUrl) {
    candidates.add(envBaseUrl);
  } else if (hostBaseUrl) {
    candidates.add(hostBaseUrl);
  }

  return Array.from(candidates);
}

// Evaluated once at module load time (not on each render) for performance.
// API_BASE_URL is the primary URL exposed via getApiBaseUrl() for display in errors.
const API_BASE_URLS = resolveApiBaseUrlCandidates();
const API_BASE_URL = API_BASE_URLS[0] ?? "";

/**
 * apiRequestWithFallbacks
 *
 * Core HTTP dispatch function that tries each candidate API base URL in order.
 *
 * Fallback logic (important invariant maintained throughout the app):
 *   - A 404 response from a non-last candidate URL → continue to next URL.
 *     Rationale: a 404 from an intermediate host often means the URL was wrong
 *     (e.g. the LAN IP changed), not that the resource truly doesn't exist.
 *   - A 401 or 403 → return immediately (auth error is authoritative from any host).
 *   - Any 4xx other than 404 → return immediately (client error, not URL routing issue).
 *   - Network timeout (AbortError) → catch and try next URL.
 *   - If all URLs fail → throw the last error.
 *
 * The AbortController timeout is per-attempt, not cumulative.
 * Authorization header is injected here if accessToken is provided.
 */
async function apiRequestWithFallbacks(path: string, options: ApiRequestOptions = {}, accessToken?: string) {
  if (API_BASE_URLS.length === 0) {
    throw new Error("API base URL is not configured. Set EXPO_PUBLIC_API_URL or start Expo Go on LAN so the host can be detected.");
  }

  let lastError: unknown = null;

  for (const baseUrl of API_BASE_URLS) {
    const controller = new AbortController();
    const timeoutMs = typeof options.timeoutMs === "number" ? options.timeoutMs : DEFAULT_REQUEST_TIMEOUT_MS;
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${baseUrl}${path}`, {
        ...options,
        headers: {
          "Content-Type": "application/json",
          ...(options.headers || {}),
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        signal: controller.signal,
      });

      if (response.ok || response.status === 401 || response.status === 403) {
        return response;
      }

      if (response.status === 404 && baseUrl !== API_BASE_URLS[API_BASE_URLS.length - 1]) {
        lastError = new Error(`HTTP 404 from ${baseUrl}`);
        continue;
      }

      if (response.status >= 400 && response.status < 500) {
        return response;
      }

      if (baseUrl === API_BASE_URLS[API_BASE_URLS.length - 1]) {
        return response;
      }

      lastError = new Error(`HTTP ${response.status} from ${baseUrl}`);
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Unable to reach any configured API base URL for ${path}.`);
}

// ── Backend response shape ────────────────────────────────────────────────────
// snake_case fields from Django REST Framework, mapped to camelCase in mapBackendUser.
interface BackendUser {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string;
  national_id: string;
  role: UserRole;
  status: UserStatus;
  date_joined_group: string;
}

// JWT token pair returned by /auth/login/ and /auth/token/refresh/
interface AuthTokens {
  access: string;
  refresh: string;
}

/**
 * mapBackendUser
 * Converts Django's snake_case user response to the mobile camelCase User shape.
 * name is derived by joining first_name + last_name; falls back to username then email
 * if the name fields are empty (common for the auto-created admin account).
 */
function mapBackendUser(user: BackendUser): User {
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
  return {
    id: String(user.id),
    name: fullName || user.username || user.email,
    email: user.email,
    phone: user.phone || "",
    role: user.role,
    status: user.status,
    nationalId: user.national_id || "",
    joinDate: user.date_joined_group,
  };
}

// Thin wrapper kept for future middleware insertion (logging, rate limiting, etc.)
async function apiRequest(path: string, options: ApiRequestOptions = {}, accessToken?: string) {
  return apiRequestWithFallbacks(path, options, accessToken);
}

/**
 * AuthProvider
 *
 * Root provider component wrapping the entire app (_layout.tsx).
 * All authentication state lives here; child components access it via useAuth().
 *
 * State:
 *   user      — null when logged out, populated User object when authenticated.
 *   isLoading — true during the initial hydration phase (checking AsyncStorage).
 *               Screens should render a loading indicator while this is true to
 *               avoid a flash of the login screen for already-authenticated users.
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Hydrate auth state from AsyncStorage once on mount.
    // This must run before any screen renders to prevent the login flash.
    loadAuthState();
  }, []);

  /**
   * loadAuthState
   * Two-phase hydration on app launch:
   *   Phase 1 — Render immediately from cached user in AsyncStorage so the UI
   *             doesn't show a blank/loading screen longer than necessary.
   *   Phase 2 — Re-validate by calling /auth/me/ with the stored access token.
   *             If valid: update user state with fresh data from server.
   *             If invalid (token expired, server unreachable): clear storage and
   *             redirect to login (user is set to null).
   */
  async function loadAuthState() {
    try {
      const storedUser = await AsyncStorage.getItem(AUTH_USER_STORAGE_KEY);
      const storedTokens = await AsyncStorage.getItem(AUTH_TOKENS_STORAGE_KEY);

      if (storedUser) {
        setUser(JSON.parse(storedUser) as User);
      }

      if (!storedTokens) {
        return;
      }

      const tokens = JSON.parse(storedTokens) as AuthTokens;
      const hydratedUser = await fetchCurrentUser(tokens.access, tokens.refresh);
      if (hydratedUser) {
        setUser(hydratedUser);
        await AsyncStorage.setItem(AUTH_USER_STORAGE_KEY, JSON.stringify(hydratedUser));
      } else {
        await clearAuthStorage();
        setUser(null);
      }
    } catch {
      await clearAuthStorage();
    } finally {
      setIsLoading(false);
    }
  }

  /** Atomically removes both auth keys from AsyncStorage on logout or auth failure. */
  async function clearAuthStorage() {
    await AsyncStorage.multiRemove([AUTH_TOKENS_STORAGE_KEY, AUTH_USER_STORAGE_KEY]);
  }

  /** Reads the stored JWT token pair. Returns null if not logged in. */
  async function getStoredTokens() {
    const storedTokens = await AsyncStorage.getItem(AUTH_TOKENS_STORAGE_KEY);
    if (!storedTokens) {
      return null;
    }

    return JSON.parse(storedTokens) as AuthTokens;
  }

  /** Returns only the access token string (convenience shortcut for GroupContext). */
  async function getAccessToken() {
    const tokens = await getStoredTokens();
    return tokens?.access ?? null;
  }

  /** Persists both tokens and user object together atomically (multiSet is atomic). */
  async function persistAuth(tokens: AuthTokens, backendUser: User) {
    await AsyncStorage.multiSet([
      [AUTH_TOKENS_STORAGE_KEY, JSON.stringify(tokens)],
      [AUTH_USER_STORAGE_KEY, JSON.stringify(backendUser)],
    ]);
  }

  /** Updates only the tokens (used after a silent token refresh, user object unchanged). */
  async function persistTokens(tokens: AuthTokens) {
    await AsyncStorage.setItem(AUTH_TOKENS_STORAGE_KEY, JSON.stringify(tokens));
  }

  /** Fetches the authenticated user's profile from /auth/me/. Returns null on failure. */
  async function fetchCurrentUser(accessToken: string, refreshToken?: string) {
    const response = await authenticatedRequest("/auth/me/", {}, accessToken, refreshToken);
    if (!response.ok) {
      return null;
    }

    return mapBackendUser((await response.json()) as BackendUser);
  }

  /**
   * refreshAccessToken
   * Calls /auth/token/refresh/ with the stored refresh token.
   * Django SimpleJWT issues a new access token; the refresh token is reused
   * (ROTATE_REFRESH_TOKENS is false by default in this project).
   * Returns null if the refresh token is expired or the server is unreachable.
   */
  async function refreshAccessToken(refreshToken: string) {
    const response = await apiRequest("/auth/token/refresh/", {
      method: "POST",
      body: JSON.stringify({ refresh: refreshToken }),
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as { access?: string };
    if (!data.access) {
      return null;
    }

    return { access: data.access, refresh: refreshToken };
  }

  /**
   * authenticatedRequest
   *
   * The primary method used by GroupContext and screen components to make
   * authenticated API calls without managing tokens directly.
   *
   * 401 → Refresh + Retry flow:
   *   1. Send request with current access token.
   *   2. If 401 received AND a refresh token exists → call refreshAccessToken().
   *   3. Persist new tokens → retry original request with new access token.
   *   4. If the retry also returns 401 (refresh was rejected) → clear storage
   *      (force logout so the user is sent back to the login screen).
   *
   * AbortError (timeout) → wrapped in a user-friendly message listing the tried URLs.
   */
  async function authenticatedRequest(
    path: string,
    options: ApiRequestOptions = {},
    accessToken?: string,
    refreshToken?: string,
  ) {
    try {
      const tokens = accessToken
        ? { access: accessToken, refresh: refreshToken }
        : await getStoredTokens();

      // Normal path: send request with current access token.
      const response = await apiRequest(path, options, tokens?.access);
      if (response.status !== 401 || !tokens?.refresh) {
        return response;
      }

      // Token expired: refresh once and retry the original request.
      const refreshed = await refreshAccessToken(tokens.refresh);
      if (!refreshed) {
        // Refresh token also expired — force logout
        await clearAuthStorage();
        return response;
      }

      const retryResponse = await apiRequest(path, options, refreshed.access);
      if (retryResponse.status === 401) {
        // Even the new token was rejected — clear auth and return 401
        await clearAuthStorage();
        return retryResponse;
      }

      // Persist new tokens so future requests use the refreshed access token
      await persistTokens(refreshed);

      return retryResponse;
    } catch (error: any) {
      if (error?.name === "AbortError") {
        const timeoutMs = typeof options.timeoutMs === "number" ? options.timeoutMs : DEFAULT_REQUEST_TIMEOUT_MS;
        throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s while connecting to the API. Tried ${API_BASE_URLS.join(", ")}. Check that Django is running and reachable from this device.`);
      }

      throw error;
    }
  }

  /**
   * login
   * POSTs credentials to /auth/login/ (Django SimpleJWT token obtain endpoint).
   * On success: persists tokens + user, sets user state, returns welcome message.
   * username field is the email address — Django's CustomTokenObtainPairSerializer
   * overrides the username lookup to accept email.
   */
  async function login(email: string, password: string) {
    try {
      const response = await apiRequest("/auth/login/", {
        method: "POST",
        body: JSON.stringify({ username: email, password }),
      });

      const payload = await response.json();
      if (!response.ok) {
        return { success: false, message: payload?.detail || "Invalid email or password. Please try again." };
      }

      const tokens = payload as AuthTokens;
      const backendUser = await fetchCurrentUser(tokens.access, tokens.refresh);
      if (!backendUser) {
        return { success: false, message: "Login succeeded, but the account could not be loaded." };
      }

      await persistAuth(tokens, backendUser);
      setUser(backendUser);
      return { success: true, message: `Welcome back, ${backendUser.name}! Login successful.` };
    } catch {
      return { success: false, message: `Unable to connect to the authentication server at ${API_BASE_URL}. Make sure Django is running, the tunnel is active, and this APK was built with the current tunnel URL.` };
    }
  }

  /** Clears auth storage and resets user to null, triggering navigation to login screen. */
  async function logout() {
    await clearAuthStorage();
    setUser(null);
  }

  /**
   * register
   * POSTs to /auth/register/ then immediately calls login() on success.
   * This avoids a separate "please log in" step after registration.
   * Note: The backend auto-promotes the first registered user to admin role.
   * The name is split on whitespace to produce first_name / last_name for Django.
   */
  async function register(data: RegisterData) {
    try {
      const [firstName, ...lastNameParts] = data.name.trim().split(/\s+/);
      const response = await apiRequest("/auth/register/", {
        method: "POST",
        body: JSON.stringify({
          username: data.email,
          email: data.email,
          first_name: firstName || data.name.trim(),
          last_name: lastNameParts.join(" "),
          password: data.password,
          phone: data.phone,
          national_id: data.nationalId,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        return { success: false, message: payload?.detail || "Unable to create your account." };
      }

      const loginResult = await login(data.email, data.password);
      if (!loginResult.success) {
        return { success: false, message: payload?.message || loginResult.message };
      }

      return { success: true, message: payload?.message || `Welcome to Mukando, ${data.name}! Your account has been created.` };
    } catch {
      return { success: false, message: `Unable to connect to the authentication server at ${API_BASE_URL}. Make sure Django is running, the tunnel is active, and this APK was built with the current tunnel URL.` };
    }
  }

  /**
   * forgotPassword
   * Triggers a 6-digit OTP email from the backend.
   * Security note: The backend always returns HTTP 200 regardless of whether the
   * email exists (constant-time response) to prevent user enumeration attacks.
   * The success message is deliberately vague: "A code was sent if the account exists."
   */
  async function forgotPassword(email: string) {
    try {
      const response = await apiRequest("/auth/forgot-password/", {
        method: "POST",
        body: JSON.stringify({ email }),
      });

      const payload = await response.json();
      if (!response.ok) {
        return { success: false, message: payload?.detail || "No account found with that email address." };
      }

      return { success: true, message: payload?.message || "A 6-digit reset code has been sent to your email." };
    } catch {
      return { success: false, message: `Unable to connect to the authentication server at ${API_BASE_URL}. Make sure Django is running, the tunnel is active, and this APK was built with the current tunnel URL.` };
    }
  }

  /**
   * resetPassword
   * Verifies the OTP and sets the new password in a single call.
   * The backend marks the OTP as used after verification to prevent replay attacks.
   */
  async function resetPassword(email: string, otp: string, password: string) {
    try {
      const response = await apiRequest("/auth/reset-password/", {
        method: "POST",
        body: JSON.stringify({ email, otp, password }),
      });

      const payload = await response.json();
      if (!response.ok) {
        return { success: false, message: payload?.detail || "Invalid or expired reset code." };
      }

      return { success: true, message: payload?.message || "Password reset successfully. You can now log in." };
    } catch {
      return { success: false, message: `Unable to connect to the authentication server at ${API_BASE_URL}. Make sure Django is running.` };
    }
  }

  /**
   * changePassword
   * Requires the current password as verification before updating.
   * Uses authenticatedRequest (not apiRequest) so the current JWT is included.
   */
  async function changePassword(currentPassword: string, newPassword: string) {
    try {
      const response = await authenticatedRequest("/auth/change-password/", {
        method: "POST",
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });

      const payload = await response.json();
      if (!response.ok) {
        return { success: false, message: payload?.detail || "Failed to change password." };
      }

      return { success: true, message: payload?.message || "Password changed successfully." };
    } catch {
      return { success: false, message: "Unable to connect. Please try again." };
    }
  }

  return (
    <AuthContext.Provider value={{ user, isLoading, login, logout, register, forgotPassword, resetPassword, changePassword, authenticatedRequest, getApiBaseUrl: () => API_BASE_URL, getAccessToken }}>
      {children}
    </AuthContext.Provider>
  );
}

/**
 * useAuth
 * Convenience hook — enforces that AuthContext is always accessed inside an AuthProvider.
 * Throws a clear error message rather than a cryptic "undefined is not an object" if
 * a component is accidentally rendered outside the provider tree.
 */
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
