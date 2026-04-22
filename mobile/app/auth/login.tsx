import React, { useState } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "@/context/AuthContext";
import { useColors } from "@/hooks/useColors";
import { InputField } from "@/components/InputField";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Toast } from "@/components/Toast";

export default function LoginScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { login } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [toast, setToast] = useState({ visible: false, message: "", type: "success" as "success" | "error" | "info" });

  function validate() {
    let valid = true;
    if (!email.trim()) { setEmailError("Email is required"); valid = false; } else setEmailError("");
    if (!password) { setPasswordError("Password is required"); valid = false; } else setPasswordError("");
    return valid;
  }

  async function handleLogin() {
    if (!validate()) return;
    setLoading(true);
    try {
      const res = await login(email.trim(), password);
      if (res.success) {
        setToast({ visible: true, message: res.message, type: "success" });
        setTimeout(() => router.replace("/(tabs)"), 1500);
      } else {
        setToast({ visible: true, message: res.message, type: "error" });
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Toast
        visible={toast.visible}
        message={toast.message}
        type={toast.type}
        onHide={() => setToast((t) => ({ ...t, visible: false }))}
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 32 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Header */}
          <View style={styles.header}>
            <View style={[styles.logoContainer, { backgroundColor: colors.primary }]}>
              <Text style={styles.logoText}>M</Text>
            </View>
            <Text style={[styles.appName, { color: colors.primary }]}>Mukando</Text>
            <Text style={[styles.tagline, { color: colors.mutedForeground }]}>
              Digital Savings System
            </Text>
          </View>

          {/* Form card */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.formTitle, { color: colors.foreground }]}>Welcome back</Text>
            <Text style={[styles.formSubtitle, { color: colors.mutedForeground }]}>
              Sign in to your account
            </Text>

            <View style={styles.fields}>
              <InputField
                label="Email Address"
                value={email}
                onChangeText={setEmail}
                placeholder="Enter your email"
                keyboardType="email-address"
                autoCapitalize="none"
                leftIcon="mail"
                error={emailError}
              />
              <InputField
                label="Password"
                value={password}
                onChangeText={setPassword}
                placeholder="Enter your password"
                secureTextEntry
                leftIcon="lock"
                error={passwordError}
              />
            </View>

            <TouchableOpacity
              onPress={() => router.push("/auth/forgot-password")}
              style={styles.forgotContainer}
              activeOpacity={0.7}
            >
              <Text style={[styles.forgotText, { color: colors.primary }]}>
                Forgot Password?
              </Text>
            </TouchableOpacity>

            <PrimaryButton
              title="Sign In"
              onPress={handleLogin}
              loading={loading}
              style={styles.submitBtn}
            />
          </View>

          {/* Register link */}
          <View style={styles.registerRow}>
            <Text style={[styles.registerLabel, { color: colors.mutedForeground }]}>
              Don't have an account?{" "}
            </Text>
            <TouchableOpacity onPress={() => router.push("/auth/register")} activeOpacity={0.7}>
              <Text style={[styles.registerLink, { color: colors.primary }]}>Create Account</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { flexGrow: 1, paddingHorizontal: 20, gap: 24 },
  header: { alignItems: "center", gap: 8 },
  logoContainer: {
    width: 72,
    height: 72,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  logoText: { fontSize: 36, fontFamily: "Inter_700Bold", color: "#fff" },
  appName: { fontSize: 26, fontFamily: "Inter_700Bold", letterSpacing: -0.5 },
  tagline: { fontSize: 14, fontFamily: "Inter_400Regular" },
  card: {
    borderRadius: 20,
    padding: 24,
    gap: 6,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 3,
  },
  formTitle: { fontSize: 22, fontFamily: "Inter_700Bold", letterSpacing: -0.4 },
  formSubtitle: { fontSize: 14, fontFamily: "Inter_400Regular", marginBottom: 8 },
  fields: { gap: 14, marginVertical: 8 },
  forgotContainer: { alignSelf: "flex-end", marginBottom: 4 },
  forgotText: { fontSize: 14, fontFamily: "Inter_500Medium" },
  submitBtn: { marginTop: 8 },
  registerRow: { flexDirection: "row", justifyContent: "center", alignItems: "center" },
  registerLabel: { fontSize: 14, fontFamily: "Inter_400Regular" },
  registerLink: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
});

