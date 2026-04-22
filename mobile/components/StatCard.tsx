import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useColors } from "@/hooks/useColors";

interface StatCardProps {
  title: string;
  value: string;
  icon: string;
  iconColor?: string;
  iconBg?: string;
  subtitle?: string;
  trend?: "up" | "down" | "neutral";
}

export function StatCard({ title, value, icon, iconColor, iconBg, subtitle, trend }: StatCardProps) {
  const colors = useColors();
  const bgColor = iconBg ?? colors.secondary;
  const fgColor = iconColor ?? colors.primary;

  return (
    <View style={[styles.card, { backgroundColor: colors.card, shadowColor: colors.shadow, borderColor: colors.border }]}>
      <View style={[styles.iconContainer, { backgroundColor: bgColor }]}>
        <Feather name={icon as any} size={20} color={fgColor} />
      </View>
      <View style={styles.content}>
        <Text numberOfLines={2} style={[styles.title, { color: colors.mutedForeground }]}>{title}</Text>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.value, { color: colors.foreground }]}>{value}</Text>
        {subtitle && (
          <View style={styles.subtitleRow}>
            {trend === "up" && <Feather name="trending-up" size={12} color={colors.success} />}
            {trend === "down" && <Feather name="trending-down" size={12} color={colors.destructive} />}
            <Text numberOfLines={2} style={[styles.subtitle, { color: trend === "up" ? colors.success : trend === "down" ? colors.destructive : colors.mutedForeground }]}> 
              {subtitle}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 14,
    padding: 16,
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 1,
    shadowRadius: 8,
    elevation: 3,
    borderWidth: 1,
  },
  iconContainer: {
    width: 46,
    height: 46,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  content: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
    gap: 2,
  },
  title: {
    fontSize: 12,
    fontFamily: "Inter_500Medium",
    letterSpacing: 0.3,
  },
  value: {
    fontSize: 22,
    fontFamily: "Inter_700Bold",
    letterSpacing: -0.5,
  },
  subtitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 2,
  },
  subtitle: {
    fontSize: 12,
    fontFamily: "Inter_400Regular",
  },
});
