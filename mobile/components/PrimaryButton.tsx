import React from "react";
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, TouchableOpacityProps } from "react-native";
import * as Haptics from "expo-haptics";
import { useColors } from "@/hooks/useColors";

interface PrimaryButtonProps extends TouchableOpacityProps {
  title: string;
  loading?: boolean;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}

export function PrimaryButton({ title, loading, variant = "primary", size = "md", onPress, disabled, style, ...props }: PrimaryButtonProps) {
  const colors = useColors();

  const handlePress = (e: any) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onPress?.(e);
  };

  const bgMap = {
    primary: colors.primary,
    secondary: colors.secondary,
    ghost: "transparent",
    danger: colors.destructive,
  };
  const textMap = {
    primary: colors.primaryForeground,
    secondary: colors.primary,
    ghost: colors.primary,
    danger: colors.destructiveForeground,
  };
  const sizeMap = {
    sm: { padding: 10, fontSize: 14, borderRadius: 10 },
    md: { padding: 15, fontSize: 15, borderRadius: 12 },
    lg: { padding: 18, fontSize: 16, borderRadius: 14 },
  };

  const s = sizeMap[size];
  const bg = disabled ? colors.muted : bgMap[variant];
  const textColor = disabled ? colors.mutedForeground : textMap[variant];

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={handlePress}
      disabled={disabled || loading}
      style={[
        styles.btn,
        {
          backgroundColor: bg,
          paddingVertical: s.padding,
          borderRadius: s.borderRadius,
          borderWidth: variant === "ghost" || variant === "secondary" ? 1 : 0,
          borderColor: variant === "secondary" ? colors.primary : variant === "ghost" ? colors.border : "transparent",
        },
        style,
      ]}
      {...props}
    >
      {loading ? (
        <ActivityIndicator color={textColor} size="small" />
      ) : (
        <Text style={[styles.label, { color: textColor, fontSize: s.fontSize }]}>{title}</Text>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  btn: {
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 8,
  },
  label: {
    fontFamily: "Inter_600SemiBold",
    letterSpacing: 0.2,
  },
});
