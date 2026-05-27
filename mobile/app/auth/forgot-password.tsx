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
  const { forgotPassword, resetPassword } = useAuth();

  // Step 1 — email
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState("");
  const [step, setStep] = useState<"email" | "otp" | "done">("email");

  // Step 2 — OTP + new password
  const [otp, setOtp] = useState("");
  const [otpError, setOtpError] = useState("");
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmError, setConfirmError] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState({ visible: false, message: "", type: "success" as "success" | "error" });

  // ── Step 1: request OTP ──────────────────────────────────────────────────
  async function handleRequestOtp() {
    if (!email.trim()) { setEmailError("Email is required"); return; }
    setEmailError("");
    setLoading(true);
    try {
      const res = await forgotPassword(email.trim().toLowerCase());
      if (res.success) {
        setStep("otp");
        setToast({ visible: true, message: "A 6-digit code has been sent to your email.", type: "success" });
      } else {
        setToast({ visible: true, message: res.message, type: "error" });
      }
    } finally {
      setLoading(false);
    }
  }

  // ── Step 2: verify OTP + set new password ────────────────────────────────
  async function handleResetPassword() {
    let valid = true;
    if (!otp.trim() || otp.length !== 6) { setOtpError("Enter the 6-digit code from your email"); valid = false; }
    else setOtpError("");
    if (password.length < 8) { setPasswordError("Password must be at least 8 characters"); valid = false; }
    else setPasswordError("");
    if (password !== confirmPassword) { setConfirmError("Passwords do not match"); valid = false; }
    else setConfirmError("");
    if (!valid) return;

    setLoading(true);
    try {
      const res = await resetPassword(email.trim().toLowerCase(), otp.trim(), password);
      if (res.success) {
        setStep("done");
      } else {
        setToast({ visible: true, message: res.message, type: "error" });
      }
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
          {step !== "done" && (
            <TouchableOpacity
              onPress={() => (step === "otp" ? setStep("email") : router.back())}
              style={styles.backBtn}
              activeOpacity={0.7}
            >
              <Feather name="arrow-left" size={22} color={colors.foreground} />
            </TouchableOpacity>
          )}

          <View style={[styles.iconBox, { backgroundColor: colors.secondary }]}>
            <Feather name={step === "done" ? "check-circle" : "lock"} size={32} color={colors.primary} />
          </View>

          {/* ── Step 1: Email ── */}
          {step === "email" && (
            <>
              <Text style={[styles.title, { color: colors.foreground }]}>Forgot Password?</Text>
              <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
                Enter the email address linked to your account. We'll send a 6-digit reset code.
              </Text>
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
                <PrimaryButton title="Send Reset Code" onPress={handleRequestOtp} loading={loading} style={{ marginTop: 8 }} />
              </View>
            </>
          )}

          {/* ── Step 2: OTP + new password ── */}
          {step === "otp" && (
            <>
              <Text style={[styles.title, { color: colors.foreground }]}>Enter Reset Code</Text>
              <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
                We sent a 6-digit code to <Text style={{ fontFamily: "Inter_600SemiBold", color: colors.foreground }}>{email}</Text>.
                {"\n"}Enter it below along with your new password. The code expires in 15 minutes.
              </Text>
              <View style={styles.form}>
                <InputField
                  label="6-Digit Code"
                  value={otp}
                  onChangeText={(v) => setOtp(v.replace(/[^0-9]/g, "").slice(0, 6))}
                  placeholder="123456"
                  keyboardType="number-pad"
                  leftIcon="key"
                  error={otpError}
                />
                <InputField
                  label="New Password"
                  value={password}
                  onChangeText={setPassword}
                  placeholder="At least 8 characters"
                  secureTextEntry={!showPassword}
                  leftIcon="lock"
                  rightIcon={showPassword ? "eye-off" : "eye"}
                  onRightIconPress={() => setShowPassword((v) => !v)}
                  error={passwordError}
                />
                <InputField
                  label="Confirm New Password"
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder="Re-enter new password"
                  secureTextEntry={!showPassword}
                  leftIcon="lock"
                  error={confirmError}
                />
                <PrimaryButton title="Reset Password" onPress={handleResetPassword} loading={loading} style={{ marginTop: 8 }} />
              </View>
              <TouchableOpacity
                onPress={() => { setStep("email"); setOtp(""); setPassword(""); setConfirmPassword(""); }}
                style={styles.resendLink}
                activeOpacity={0.7}
              >
                <Text style={[styles.resendText, { color: colors.primary }]}>Didn't receive a code? Try again</Text>
              </TouchableOpacity>
            </>
          )}

          {/* ── Step 3: Done ── */}
          {step === "done" && (
            <>
              <Text style={[styles.title, { color: colors.foreground }]}>Password Reset!</Text>
              <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
                Your password has been changed successfully. You can now sign in with your new password.
              </Text>
              <View style={[styles.successBox, { backgroundColor: colors.secondary, borderColor: colors.primary }]}>
                <Feather name="check-circle" size={28} color={colors.primary} />
                <Text style={[styles.successText, { color: colors.primary }]}>Password changed successfully!</Text>
              </View>
              <PrimaryButton title="Back to Sign In" onPress={() => router.replace("/auth/login")} style={{ marginTop: 8 }} />
            </>
          )}

          {step !== "done" && (
            <TouchableOpacity onPress={() => router.replace("/auth/login")} style={styles.backLink} activeOpacity={0.7}>
              <Feather name="arrow-left" size={14} color={colors.primary} />
              <Text style={[styles.backLinkText, { color: colors.primary }]}>Back to Sign In</Text>
            </TouchableOpacity>
          )}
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
  resendLink: { alignItems: "center", marginTop: 16 },
  resendText: { fontSize: 14, fontFamily: "Inter_500Medium" },
});

