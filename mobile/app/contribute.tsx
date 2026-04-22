import React, { useState } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useAuth } from "@/context/AuthContext";
import { useGroup } from "@/context/GroupContext";
import { useColors } from "@/hooks/useColors";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Toast } from "@/components/Toast";

export default function ContributeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { contributionAmount, contributionCycle, interestRate, makeContribution, getMemberBalance } = useGroup();
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState({ visible: false, message: "", type: "success" as "success" | "error" });
  const cycleLabel = contributionCycle === "bi-weekly" ? "Every 2 weeks" : contributionCycle.charAt(0).toUpperCase() + contributionCycle.slice(1);

  const balance = user ? getMemberBalance(user.id) : 0;

  async function handleContribute() {
    if (!user) return;
    if (user.status === "suspended") {
      setToast({ visible: true, message: "Your account is suspended. You cannot make contributions.", type: "error" });
      return;
    }
    setLoading(true);
    try {
      await makeContribution(user.id, user.name);
      setToast({ visible: true, message: `Contribution of $${contributionAmount} recorded successfully!`, type: "success" });
      setTimeout(() => router.replace("/(tabs)"), 1800);
    } catch (error: any) {
      setToast({
        visible: true,
        message: error?.message || "Unable to record contribution.",
        type: "error",
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Toast visible={toast.visible} message={toast.message} type={toast.type} onHide={() => setToast((t) => ({ ...t, visible: false }))} />

      <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
        <TouchableOpacity onPress={() => router.replace("/(tabs)")} activeOpacity={0.7}>
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.foreground }]}>Make Contribution</Text>
        <View style={{ width: 22 }} />
      </View>

      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}>
        {/* Amount display */}
        <View style={[styles.amountCard, { backgroundColor: colors.primary }]}>
          <Text style={styles.amountLabel}>{cycleLabel} Contribution</Text>
          <Text style={styles.amountValue}>${contributionAmount.toLocaleString()}</Text>
          <Text style={styles.amountNote}>Configured by admin for all members</Text>
        </View>

        {/* Current balance */}
        <View style={[styles.infoCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.infoTitle, { color: colors.foreground }]}>Current Balance</Text>
          <Text style={[styles.infoValue, { color: colors.primary }]}>${balance.toLocaleString()}</Text>
          <Text style={[styles.infoSub, { color: colors.mutedForeground }]}>After contribution: ${(balance + contributionAmount).toLocaleString()}</Text>
        </View>

        {/* Info items */}
        <View style={[styles.detailCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <DetailRow icon="user" label="Member" value={user?.name ?? ""} colors={colors} />
          <DetailRow icon="repeat" label="Contribution Cycle" value={cycleLabel} colors={colors} />
          <DetailRow icon="percent" label="Loan Interest Rate" value={`${interestRate}%`} colors={colors} />
          <DetailRow icon="dollar-sign" label="Amount" value={`$${contributionAmount}`} colors={colors} last />
        </View>

        <PrimaryButton title="Confirm Contribution" onPress={handleContribute} loading={loading} size="lg" style={{ marginTop: 8 }} />
        <PrimaryButton title="Cancel" onPress={() => router.replace("/(tabs)")} variant="ghost" size="lg" />
      </ScrollView>
    </View>
  );
}

function DetailRow({ icon, label, value, colors, last }: any) {
  return (
    <View style={[styles.detailRow, { borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border }]}>
      <Feather name={icon} size={16} color={colors.mutedForeground} />
      <Text style={[styles.detailLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <Text style={[styles.detailValue, { color: colors.foreground }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingBottom: 16 },
  title: { fontSize: 18, fontFamily: "Inter_700Bold" },
  content: { paddingHorizontal: 20, gap: 16 },
  amountCard: { borderRadius: 20, padding: 28, alignItems: "center", gap: 6 },
  amountLabel: { color: "rgba(255,255,255,0.75)", fontSize: 14, fontFamily: "Inter_500Medium" },
  amountValue: { color: "#fff", fontSize: 48, fontFamily: "Inter_700Bold", letterSpacing: -1 },
  amountNote: { color: "rgba(255,255,255,0.6)", fontSize: 13, fontFamily: "Inter_400Regular" },
  infoCard: { borderRadius: 16, padding: 20, alignItems: "center", gap: 4, borderWidth: 1 },
  infoTitle: { fontSize: 13, fontFamily: "Inter_500Medium" },
  infoValue: { fontSize: 32, fontFamily: "Inter_700Bold", letterSpacing: -0.5 },
  infoSub: { fontSize: 13, fontFamily: "Inter_400Regular" },
  detailCard: { borderRadius: 16, padding: 20, borderWidth: 1, gap: 4 },
  detailRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12 },
  detailLabel: { fontSize: 14, fontFamily: "Inter_400Regular", flex: 1 },
  detailValue: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
});
