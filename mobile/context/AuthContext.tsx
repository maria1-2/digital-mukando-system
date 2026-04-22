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
  authenticatedRequest: (path: string, options?: RequestInit) => Promise<Response>;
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
const AUTH_TOKENS_STORAGE_KEY = "mukando_auth_tokens";
const AUTH_USER_STORAGE_KEY = "mukando_user";

// Resolve API URL in this order: explicit env var, Expo host-derived LAN URL, then final hardcoded fallback.
function resolveApiBaseUrl() {
  const envBaseUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (envBaseUrl) {
    const normalizedEnvBaseUrl = envBaseUrl
      .replace(/^http\/\//i, "http://")
      .replace(/^https\/\//i, "https://")
      .replace(/\/+$/g, "");

    try {
      const parsedUrl = new URL(normalizedEnvBaseUrl);
      if (parsedUrl.port === "8081" || parsedUrl.hostname === "localhost:8081") {
        throw new Error("Expo dev server URL is not a Django API endpoint.");
      }

      return normalizedEnvBaseUrl;
    } catch {
      // If env value is malformed, attempt host-based detection for local dev.
    }
  }

  const hostUri = Constants.expoConfig?.hostUri || Constants.manifest2?.extra?.expoClient?.hostUri;
  if (typeof hostUri === "string" && hostUri.includes(":")) {
    const host = hostUri.split(":")[0];
    return `http://${host}:8000/api`;
  }

  return "http://172.16.3.16:8000/api";
}

const API_BASE_URL = resolveApiBaseUrl();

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

interface AuthTokens {
  access: string;
  refresh: string;
}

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

async function apiRequest(path: string, options: RequestInit = {}, accessToken?: string) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    return await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    loadAuthState();
  }, []);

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

  async function clearAuthStorage() {
    await AsyncStorage.multiRemove([AUTH_TOKENS_STORAGE_KEY, AUTH_USER_STORAGE_KEY]);
  }

  async function getStoredTokens() {
    const storedTokens = await AsyncStorage.getItem(AUTH_TOKENS_STORAGE_KEY);
    if (!storedTokens) {
      return null;
    }

    return JSON.parse(storedTokens) as AuthTokens;
  }

  async function getAccessToken() {
    const tokens = await getStoredTokens();
    return tokens?.access ?? null;
  }

  async function persistAuth(tokens: AuthTokens, backendUser: User) {
    await AsyncStorage.multiSet([
      [AUTH_TOKENS_STORAGE_KEY, JSON.stringify(tokens)],
      [AUTH_USER_STORAGE_KEY, JSON.stringify(backendUser)],
    ]);
  }

  async function persistTokens(tokens: AuthTokens) {
    await AsyncStorage.setItem(AUTH_TOKENS_STORAGE_KEY, JSON.stringify(tokens));
  }

  async function fetchCurrentUser(accessToken: string, refreshToken?: string) {
    const response = await authenticatedRequest("/auth/me/", {}, accessToken, refreshToken);
    if (!response.ok) {
      return null;
    }

    return mapBackendUser((await response.json()) as BackendUser);
  }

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

  async function authenticatedRequest(
    path: string,
    options: RequestInit = {},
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
        await clearAuthStorage();
        return response;
      }

      const retryResponse = await apiRequest(path, options, refreshed.access);
      if (retryResponse.status === 401) {
        await clearAuthStorage();
        return retryResponse;
      }

      await persistTokens(refreshed);

      return retryResponse;
    } catch (error: any) {
      if (error?.name === "AbortError") {
        throw new Error(`Request timed out while connecting to ${API_BASE_URL}. Check that Django is running and reachable.`);
      }

      throw error;
    }
  }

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

  async function logout() {
    await clearAuthStorage();
    setUser(null);
  }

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

      return { success: true, message: payload?.message || "Password reset instructions have been sent to your email." };
    } catch {
      return { success: false, message: `Unable to connect to the authentication server at ${API_BASE_URL}. Make sure Django is running, the tunnel is active, and this APK was built with the current tunnel URL.` };
    }
  }

  return (
    <AuthContext.Provider value={{ user, isLoading, login, logout, register, forgotPassword, authenticatedRequest, getApiBaseUrl: () => API_BASE_URL, getAccessToken }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
