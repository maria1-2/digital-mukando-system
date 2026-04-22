import React, { useState } from "react";
import {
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
import { Feather } from "@expo/vector-icons";
import { useAuth } from "@/context/AuthContext";
import { useColors } from "@/hooks/useColors";
import { InputField } from "@/components/InputField";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Toast } from "@/components/Toast";

export default function RegisterScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { register } = useAuth();

  const [form, setForm] = useState({ name: "", email: "", phone: "", password: "", confirmPassword: "", nationalId: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState({ visible: false, message: "", type: "success" as "success" | "error" });

  function set(field: string, val: string) {
    setForm((f) => ({ ...f, [field]: val }));
    setErrors((e) => ({ ...e, [field]: "" }));
  }

  function validate() {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = "Full name is required";
    if (!form.email.trim()) e.email = "Email is required";
    else if (!/\S+@\S+\.\S+/.test(form.email)) e.email = "Enter a valid email";
    if (!form.phone.trim()) e.phone = "Phone number is required";
    if (!form.nationalId.trim()) e.nationalId = "National ID is required";
    if (!form.password) e.password = "Password is required";
    else if (form.password.length < 6) e.password = "Password must be at least 6 characters";
    if (form.password !== form.confirmPassword) e.confirmPassword = "Passwords do not match";
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function handleRegister() {
    if (!validate()) return;
    setLoading(true);
    try {
      const res = await register({ name: form.name, email: form.email, phone: form.phone, password: form.password, nationalId: form.nationalId });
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
      <Toast visible={toast.visible} message={toast.message} type={toast.type} onHide={() => setToast((t) => ({ ...t, visible: false }))} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 32 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Back button */}
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} activeOpacity={0.7}>
            <Feather name="arrow-left" size={22} color={colors.foreground} />
          </TouchableOpacity>

          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.foreground }]}>Create Account</Text>
            <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>Join the Mukando savings group</Text>
          </View>

          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.fields}>
              <InputField label="Full Name" value={form.name} onChangeText={(v) => set("name", v)} placeholder="Enter your full name" leftIcon="user" error={errors.name} />
              <InputField label="Email Address" value={form.email} onChangeText={(v) => set("email", v)} placeholder="Enter your email" keyboardType="email-address" autoCapitalize="none" leftIcon="mail" error={errors.email} />
              <InputField label="Phone Number" value={form.phone} onChangeText={(v) => set("phone", v)} placeholder="+263 77X XXX XXX" keyboardType="phone-pad" leftIcon="phone" error={errors.phone} />
              <InputField label="National ID" value={form.nationalId} onChangeText={(v) => set("nationalId", v)} placeholder="63-XXXXXXX-X-00" leftIcon="credit-card" error={errors.nationalId} />
              <InputField label="Password" value={form.password} onChangeText={(v) => set("password", v)} placeholder="Create a password" secureTextEntry leftIcon="lock" error={errors.password} hint="At least 6 characters" />
              <InputField label="Confirm Password" value={form.confirmPassword} onChangeText={(v) => set("confirmPassword", v)} placeholder="Repeat your password" secureTextEntry leftIcon="lock" error={errors.confirmPassword} />
            </View>

            <PrimaryButton title="Create Account" onPress={handleRegister} loading={loading} style={styles.submitBtn} />
          </View>

          <View style={styles.loginRow}>
            <Text style={[styles.loginLabel, { color: colors.mutedForeground }]}>Already have an account? </Text>
            <TouchableOpacity onPress={() => router.replace("/auth/login")} activeOpacity={0.7}>
              <Text style={[styles.loginLink, { color: colors.primary }]}>Sign In</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { flexGrow: 1, paddingHorizontal: 20, gap: 20 },
  backBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center", marginBottom: 8 },
  header: { gap: 4 },
  title: { fontSize: 26, fontFamily: "Inter_700Bold", letterSpacing: -0.5 },
  subtitle: { fontSize: 14, fontFamily: "Inter_400Regular" },
  card: { borderRadius: 20, padding: 24, gap: 16, borderWidth: 1 },
  fields: { gap: 14 },
  submitBtn: {},
  loginRow: { flexDirection: "row", justifyContent: "center", alignItems: "center" },
  loginLabel: { fontSize: 14, fontFamily: "Inter_400Regular" },
  loginLink: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
});
