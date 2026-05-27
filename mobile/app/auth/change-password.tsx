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

export default function ChangePasswordScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { changePassword } = useAuth();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [currentError, setCurrentError] = useState("");
  const [newError, setNewError] = useState("");
  const [confirmError, setConfirmError] = useState("");

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);

  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [toast, setToast] = useState({ visible: false, message: "", type: "success" as "success" | "error" });

  function showToast(message: string, type: "success" | "error") {
    setToast({ visible: true, message, type });
  }

  async function handleSubmit() {
    let valid = true;

    if (!currentPassword) { setCurrentError("Enter your current password"); valid = false; }
    else setCurrentError("");

    if (newPassword.length < 8) { setNewError("New password must be at least 8 characters"); valid = false; }
    else setNewError("");

    if (newPassword !== confirmPassword) { setConfirmError("Passwords do not match"); valid = false; }
    else setConfirmError("");

    if (!valid) return;

    setLoading(true);
    try {
      const res = await changePassword(currentPassword, newPassword);
      if (res.success) {
        setDone(true);
      } else {
        showToast(res.message, "error");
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
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 32 }]}
          keyboardShouldPersistTaps="handled"
        >
          {!done && (
            <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} activeOpacity={0.7}>
              <Feather name="arrow-left" size={22} color={colors.foreground} />
            </TouchableOpacity>
          )}

          <View style={[styles.iconBox, { backgroundColor: colors.secondary }]}>
            <Feather name={done ? "check-circle" : "lock"} size={32} color={colors.primary} />
          </View>

          {!done ? (
            <>
              <Text style={[styles.title, { color: colors.foreground }]}>Change Password</Text>
              <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
                Enter your current password, then choose a new one.
              </Text>

              <View style={styles.form}>
                <InputField
                  label="Current Password"
                  value={currentPassword}
                  onChangeText={setCurrentPassword}
                  placeholder="Your current password"
                  secureTextEntry={!showCurrent}
                  leftIcon="lock"
                  rightIcon={showCurrent ? "eye-off" : "eye"}
                  onRightIconPress={() => setShowCurrent((v) => !v)}
                  error={currentError}
                />
                <InputField
                  label="New Password"
                  value={newPassword}
                  onChangeText={setNewPassword}
                  placeholder="At least 8 characters"
                  secureTextEntry={!showNew}
                  leftIcon="lock"
                  rightIcon={showNew ? "eye-off" : "eye"}
                  onRightIconPress={() => setShowNew((v) => !v)}
                  error={newError}
                />
                <InputField
                  label="Confirm New Password"
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder="Re-enter new password"
                  secureTextEntry={!showNew}
                  leftIcon="lock"
                  error={confirmError}
                />
                <PrimaryButton title="Update Password" onPress={handleSubmit} loading={loading} style={{ marginTop: 8 }} />
              </View>
            </>
          ) : (
            <>
              <Text style={[styles.title, { color: colors.foreground }]}>Password Updated!</Text>
              <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
                Your password has been changed successfully.
              </Text>
              <View style={[styles.successBox, { backgroundColor: colors.secondary, borderColor: colors.primary }]}>
                <Feather name="check-circle" size={28} color={colors.primary} />
                <Text style={[styles.successText, { color: colors.primary }]}>Password changed successfully!</Text>
              </View>
              <PrimaryButton title="Back to Profile" onPress={() => router.back()} style={{ marginTop: 8 }} />
            </>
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
});
