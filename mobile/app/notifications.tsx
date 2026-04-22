import React from "react";
import { FlatList, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useAuth } from "@/context/AuthContext";
import { useGroup } from "@/context/GroupContext";
import { useColors } from "@/hooks/useColors";

export default function NotificationsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { notifications, markNotificationRead } = useGroup();

  const myNotifs = notifications.filter((n) => n.memberId === user?.id).sort((a, b) => b.date.localeCompare(a.date));

  const iconMap: Record<string, any> = {
    payment: "dollar-sign",
    loan: "credit-card",
    admin: "shield",
    general: "bell",
  };

  const colorMap: Record<string, string> = {
    payment: "#22c55e",
    loan: "#7c3aed",
    admin: colors.primary,
    general: colors.accent,
  };

  const bgMap: Record<string, string> = {
    payment: "#dcfce7",
    loan: "#ede9fe",
    admin: colors.secondary,
    general: "#fef9e7",
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
        <TouchableOpacity onPress={() => router.replace("/(tabs)")} activeOpacity={0.7}>
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.foreground }]}>Notifications</Text>
        <View style={{ width: 22 }} />
      </View>

      <FlatList
        data={myNotifs}
        keyExtractor={(n) => n.id}
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Feather name="bell-off" size={40} color={colors.mutedForeground} />
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No notifications yet</Text>
          </View>
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            onPress={() => markNotificationRead(item.id)}
            activeOpacity={0.8}
            style={[styles.notifCard, { backgroundColor: item.read ? colors.card : colors.secondary, borderColor: colors.border, borderLeftColor: item.read ? colors.border : colors.primary, borderLeftWidth: 3 }]}
          >
            <View style={[styles.notifIcon, { backgroundColor: bgMap[item.type] }]}>
              <Feather name={iconMap[item.type]} size={18} color={colorMap[item.type]} />
            </View>
            <View style={{ flex: 1 }}>
              <View style={styles.notifHeaderRow}>
                <Text style={[styles.notifTitle, { color: colors.foreground }]}>{item.title}</Text>
                {!item.read && <View style={[styles.unreadDot, { backgroundColor: colors.primary }]} />}
              </View>
              <Text style={[styles.notifMessage, { color: colors.mutedForeground }]}>{item.message}</Text>
              <Text style={[styles.notifDate, { color: colors.mutedForeground }]}>{item.date}</Text>
            </View>
          </TouchableOpacity>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingBottom: 16 },
  title: { fontSize: 20, fontFamily: "Inter_700Bold" },
  list: { paddingHorizontal: 20, gap: 10, paddingTop: 8 },
  notifCard: { borderRadius: 14, padding: 14, flexDirection: "row", gap: 12, alignItems: "flex-start", borderWidth: 1 },
  notifIcon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  notifHeaderRow: { flexDirection: "row", alignItems: "center", gap: 8, flex: 1 },
  notifTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", flex: 1 },
  unreadDot: { width: 8, height: 8, borderRadius: 4 },
  notifMessage: { fontSize: 13, fontFamily: "Inter_400Regular", lineHeight: 18, marginTop: 3 },
  notifDate: { fontSize: 11, fontFamily: "Inter_400Regular", marginTop: 4 },
  empty: { paddingTop: 80, alignItems: "center", gap: 12 },
  emptyText: { fontSize: 15, fontFamily: "Inter_500Medium" },
});
