import React, { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useAuth } from "@/context/AuthContext";
import { useColors } from "@/hooks/useColors";
import { InputField } from "@/components/InputField";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Toast } from "@/components/Toast";

export default function ForgotPasswordScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { forgotPassword } = useAuth();

  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [toast, setToast] = useState({ visible: false, message: "", type: "success" as "success" | "error" });

  async function handleReset() {
    if (!email.trim()) { setEmailError("Email is required"); return; }
    setEmailError("");
    setLoading(true);
    try {
      const res = await forgotPassword(email.trim());
      setToast({ visible: true, message: res.message, type: res.success ? "success" : "error" });
      if (res.success) setSent(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Toast visible={toast.visible} message={toast.message} type={toast.type} onHide={() => setToast((t) => ({ ...t, visible: false }))} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 32 }]}
          keyboardShouldPersistTaps="handled"
        >
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} activeOpacity={0.7}>
            <Feather name="arrow-left" size={22} color={colors.foreground} />
          </TouchableOpacity>

          <View style={[styles.iconBox, { backgroundColor: colors.secondary }]}>
            <Feather name="lock" size={32} color={colors.primary} />
          </View>

          <Text style={[styles.title, { color: colors.foreground }]}>Forgot Password?</Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
            Enter the email address associated with your account and we'll send you reset instructions.
          </Text>

          {!sent ? (
            <View style={styles.form}>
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
              <PrimaryButton title="Send Reset Instructions" onPress={handleReset} loading={loading} style={{ marginTop: 8 }} />
            </View>
          ) : (
            <View style={[styles.successBox, { backgroundColor: colors.secondary, borderColor: colors.primary }]}>
              <Feather name="check-circle" size={28} color={colors.primary} />
              <Text style={[styles.successText, { color: colors.primary }]}>
                Reset instructions sent! Check your email inbox.
              </Text>
            </View>
          )}

          <TouchableOpacity onPress={() => router.replace("/auth/login")} style={styles.backLink} activeOpacity={0.7}>
            <Feather name="arrow-left" size={14} color={colors.primary} />
            <Text style={[styles.backLinkText, { color: colors.primary }]}>Back to Sign In</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { flexGrow: 1, paddingHorizontal: 24 },
  backBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center", marginBottom: 24 },
  iconBox: { width: 72, height: 72, borderRadius: 20, alignItems: "center", justifyContent: "center", marginBottom: 20 },
  title: { fontSize: 26, fontFamily: "Inter_700Bold", letterSpacing: -0.5, marginBottom: 8 },
  subtitle: { fontSize: 15, fontFamily: "Inter_400Regular", lineHeight: 22, marginBottom: 28 },
  form: { gap: 14 },
  successBox: { borderRadius: 16, padding: 20, alignItems: "center", gap: 12, borderWidth: 1, marginBottom: 24 },
  successText: { fontSize: 15, fontFamily: "Inter_500Medium", textAlign: "center", lineHeight: 22 },
  backLink: { flexDirection: "row", alignItems: "center", gap: 6, justifyContent: "center", marginTop: 24 },
  backLinkText: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
});
