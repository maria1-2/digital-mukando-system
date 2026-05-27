import React, { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import { useAuth } from "../../context/AuthContext";
import { useColors } from "@/hooks/useColors";
import { Badge } from "@/components/Badge";
import { Toast } from "@/components/Toast";

export default function ProfileScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user, logout } = useAuth();
  const [toast, setToast] = useState({ visible: false, message: "", type: "info" as "info" | "success" });

  async function handleLogout() {
    Alert.alert("Sign Out", "Are you sure you want to sign out?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign Out",
        style: "destructive",
        onPress: async () => {
          setToast({ visible: true, message: "You have been signed out successfully.", type: "info" });
          setTimeout(async () => {
            await logout();
            router.replace("/auth/login");
          }, 1500);
        },
      },
    ]);
  }

  if (!user) return null;

  const initials = user.name.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase();

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 84 }]}
      showsVerticalScrollIndicator={false}
    >
      <Toast visible={toast.visible} message={toast.message} type={toast.type} onHide={() => setToast((t) => ({ ...t, visible: false }))} />

      <Text style={[styles.pageTitle, { color: colors.foreground }]}>Profile</Text>

      {/* Avatar + name */}
      <View style={[styles.avatarCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={[styles.avatar, { backgroundColor: colors.primary }]}>
          <Text style={styles.avatarText}>{initials}</Text>
        </View>
        <View style={styles.avatarInfo}>
          <Text style={[styles.avatarName, { color: colors.foreground }]}>{user.name}</Text>
          <Text style={[styles.avatarEmail, { color: colors.mutedForeground }]}>{user.email}</Text>
          <View style={styles.badgeRow}>
            <Badge label={user.role} variant={user.role === "admin" ? "info" : "neutral"} />
            <Badge label={user.status} variant={user.status === "active" ? "success" : "error"} />
          </View>
        </View>
      </View>

      {/* Info section */}
      <View style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Account Details</Text>
        <InfoRow icon="phone" label="Phone" value={user.phone} colors={colors} />
        <InfoRow icon="credit-card" label="National ID" value={user.nationalId} colors={colors} />
        <InfoRow icon="calendar" label="Joined" value={user.joinDate} colors={colors} />
        <InfoRow icon="shield" label="Role" value={user.role.charAt(0).toUpperCase() + user.role.slice(1)} colors={colors} last />
      </View>

      {/* Settings */}
      <View style={[styles.section, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Settings</Text>
        <SettingRow icon="bell" label="Notifications" colors={colors} />
        <SettingRow icon="lock" label="Change Password" colors={colors} onPress={() => router.push("/auth/change-password")} />
        <SettingRow icon="help-circle" label="Help & Support" colors={colors} last />
      </View>

      {/* Logout */}
      <TouchableOpacity
        onPress={handleLogout}
        activeOpacity={0.8}
        style={[styles.logoutBtn, { backgroundColor: "#fee2e2", borderColor: "#fca5a5" }]}
      >
        <Feather name="log-out" size={18} color={colors.destructive} />
        <Text style={[styles.logoutText, { color: colors.destructive }]}>Sign Out</Text>
      </TouchableOpacity>

      <Text style={[styles.version, { color: colors.mutedForeground }]}>Mukando Digital System v1.0  by Tarisai & Maria</Text>
    </ScrollView>
  );
}

function InfoRow({ icon, label, value, colors, last }: any) {
  return (
    <View style={[styles.infoRow, { borderBottomColor: colors.border, borderBottomWidth: last ? 0 : 1 }]}>
      <Feather name={icon} size={16} color={colors.mutedForeground} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.infoLabel, { color: colors.mutedForeground }]}>{label}</Text>
        <Text style={[styles.infoValue, { color: colors.foreground }]}>{value}</Text>
      </View>
    </View>
  );
}

function SettingRow({ icon, label, colors, last, onPress }: any) {
  return (
    <TouchableOpacity
      style={[styles.settingRow, { borderBottomColor: colors.border, borderBottomWidth: last ? 0 : 1 }]}
      activeOpacity={0.7}
      onPress={onPress}
    >
      <Feather name={icon} size={18} color={colors.foreground} />
      <Text style={[styles.settingLabel, { color: colors.foreground, flex: 1 }]}>{label}</Text>
      <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 16 },
  pageTitle: { fontSize: 26, fontFamily: "Inter_700Bold", letterSpacing: -0.5, marginBottom: 4 },
  avatarCard: { borderRadius: 18, padding: 20, flexDirection: "row", gap: 16, alignItems: "center", borderWidth: 1 },
  avatar: { width: 64, height: 64, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#fff", fontSize: 22, fontFamily: "Inter_700Bold" },
  avatarInfo: { flex: 1, gap: 4 },
  avatarName: { fontSize: 18, fontFamily: "Inter_700Bold", letterSpacing: -0.3 },
  avatarEmail: { fontSize: 13, fontFamily: "Inter_400Regular" },
  badgeRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  section: { borderRadius: 18, padding: 20, borderWidth: 1, gap: 4 },
  sectionTitle: { fontSize: 15, fontFamily: "Inter_700Bold", marginBottom: 8 },
  infoRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  infoLabel: { fontSize: 12, fontFamily: "Inter_400Regular" },
  infoValue: { fontSize: 14, fontFamily: "Inter_500Medium", marginTop: 1 },
  settingRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14 },
  settingLabel: { fontSize: 15, fontFamily: "Inter_500Medium" },
  logoutBtn: { borderRadius: 14, padding: 16, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, borderWidth: 1 },
  logoutText: { fontSize: 16, fontFamily: "Inter_600SemiBold" },
  version: { fontSize: 12, fontFamily: "Inter_400Regular", textAlign: "center", marginTop: 8 },
});
