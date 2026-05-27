import React, { useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useAuth } from "@/context/AuthContext";
import { useGroup } from "@/context/GroupContext";
import { useColors } from "@/hooks/useColors";
import { InputField } from "@/components/InputField";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Badge } from "@/components/Badge";
import { Toast } from "@/components/Toast";

export default function RepayScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { loans, repayLoan, groupSettings } = useGroup();

  const myLoans = loans.filter((l) => l.memberId === user?.id && l.status === "approved" && l.amountRepaid < l.totalRepayable);

  const [selectedLoanId, setSelectedLoanId] = useState<string | null>(myLoans[0]?.id ?? null);
  const [amount, setAmount] = useState("");
  const [amountError, setAmountError] = useState("");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState({ visible: false, message: "", type: "success" as "success" | "error" });

  const selectedLoan = myLoans.find((l) => l.id === selectedLoanId);

  function computeDisplayedRemaining(loan: any) {
    if (!loan) return 0;
    const principal = loan.amount;
    const baseInterest = principal * (loan.interestRate / 100);
    const baseRemaining = principal + baseInterest - loan.amountRepaid;
    if (!loan.dueDate) return Math.max(baseRemaining, 0);
    const today = new Date();
    const due = new Date(loan.dueDate);
    if (today <= due) return Math.max(baseRemaining, 0);

    const penaltyRate = (groupSettings?.latePenaltyRate ?? 0) / 100;
    const extraPenalty = principal * penaltyRate;
    return Math.max(baseRemaining + extraPenalty, 0);
  }

  function isOverdue(loan: any) {
    if (!loan?.dueDate) return false;
    return new Date() > new Date(loan.dueDate);
  }

  const remaining = computeDisplayedRemaining(selectedLoan);
  const arrearsLabel = selectedLoan && isOverdue(selectedLoan) ? "Total arrears" : "Remaining balance";
  const arrearsErrorLabel = selectedLoan && isOverdue(selectedLoan) ? "total arrears" : "remaining balance";

  async function handleRepay() {
    const parsed = parseFloat(amount);
    if (!parsed || parsed <= 0) { setAmountError("Enter a valid repayment amount"); return; }
    // Round to 2 decimals to avoid floating-point precision issues with small amounts
    const parsedRounded = Math.round(parsed * 100) / 100;
    const remainingRounded = Math.round(remaining * 100) / 100;
    if (parsedRounded > remainingRounded) { setAmountError(`Cannot exceed ${arrearsErrorLabel} of $${remainingRounded.toFixed(2)}`); return; }
    setAmountError("");
    if (!selectedLoanId) return;

    setLoading(true);
    try {
      await repayLoan(selectedLoanId, parsed);
      setToast({ visible: true, message: `Repayment of $${parsed} recorded successfully!`, type: "success" });
      setAmount("");
      setTimeout(() => router.replace("/(tabs)"), 1800);
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Toast visible={toast.visible} message={toast.message} type={toast.type} onHide={() => setToast((t) => ({ ...t, visible: false }))} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
          <TouchableOpacity onPress={() => router.replace("/(tabs)")} activeOpacity={0.7}>
            <Feather name="arrow-left" size={22} color={colors.foreground} />
          </TouchableOpacity>
          <Text style={[styles.title, { color: colors.foreground }]}>Loan Repayment</Text>
          <View style={{ width: 22 }} />
        </View>

        <FlatList
          data={myLoans}
          renderItem={null}
          keyExtractor={(l) => l.id}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Feather name="check-circle" size={48} color={colors.primary} />
              <Text style={[styles.emptyTitle, { color: colors.foreground }]}>No Active Loans</Text>
              <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>You have no outstanding loans to repay.</Text>
            </View>
          }
          ListHeaderComponent={
            myLoans.length > 0 ? (
              <View style={{ gap: 16 }}>
                <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Select Loan</Text>
                {myLoans.map((loan) => (
                  <TouchableOpacity
                    key={loan.id}
                    onPress={() => setSelectedLoanId(loan.id)}
                    activeOpacity={0.8}
                    style={[styles.loanCard, { backgroundColor: colors.card, borderColor: selectedLoanId === loan.id ? colors.primary : colors.border, borderWidth: selectedLoanId === loan.id ? 2 : 1 }]}
                  >
                    <View style={styles.loanTop}>
                      <Text style={[styles.loanAmount, { color: colors.foreground }]}>${loan.amount} Loan</Text>
                      <Badge label={`${loan.interestRate}% interest`} variant="info" />
                    </View>
                    <Text style={[styles.loanPurpose, { color: colors.mutedForeground }]}>{loan.purpose}</Text>
                    <View style={styles.progressBar}>
                      <View style={[styles.progressFill, { width: `${Math.min((loan.amountRepaid / loan.totalRepayable) * 100, 100)}%` as any, backgroundColor: colors.primary }]} />
                    </View>
                    <View style={styles.loanStats}>
                      <Text style={[styles.loanStat, { color: colors.mutedForeground }]}>Repaid: ${loan.amountRepaid}</Text>
                      <Text style={[styles.loanStat, { color: colors.destructive }]}>{isOverdue(loan) ? "Total arrears" : "Remaining balance"}: ${computeDisplayedRemaining(loan).toFixed(2)}</Text>
                    </View>
                    {loan.dueDate && <Text style={[styles.dueDate, { color: colors.mutedForeground }]}>Due: {loan.dueDate}</Text>}
                    {isOverdue(loan) && (
                      <Text style={[styles.overdueNote, { color: colors.destructive }]}>Interest + late penalty = {loan.interestRate + (groupSettings?.latePenaltyRate ?? 0)}%</Text>
                    )}
                  </TouchableOpacity>
                ))}

                {selectedLoan && (
                  <View style={{ gap: 12 }}>
                    <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Repayment Amount</Text>
                    <InputField
                      label="Amount ($)"
                      value={amount}
                      onChangeText={setAmount}
                      placeholder={`Max: $${remaining.toFixed(2)}`}
                      keyboardType="decimal-pad"
                      leftIcon="dollar-sign"
                      error={amountError}
                    />
                    <TouchableOpacity onPress={() => setAmount(remaining.toFixed(2))} activeOpacity={0.7} style={[styles.fullRepayBtn, { borderColor: colors.border, backgroundColor: colors.secondary }]}>
                      <Text style={[styles.fullRepayText, { color: colors.primary }]}>
                        Pay full {arrearsLabel.toLowerCase()} (${remaining.toFixed(2)})
                      </Text>
                    </TouchableOpacity>
                    <PrimaryButton title="Confirm Repayment" onPress={handleRepay} loading={loading} size="lg" />
                  </View>
                )}
              </View>
            ) : null
          }
        />
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingBottom: 16 },
  title: { fontSize: 18, fontFamily: "Inter_700Bold" },
  content: { paddingHorizontal: 20, gap: 16 },
  sectionTitle: { fontSize: 17, fontFamily: "Inter_700Bold" },
  loanCard: { borderRadius: 16, padding: 16, gap: 8 },
  loanTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  loanAmount: { fontSize: 18, fontFamily: "Inter_700Bold" },
  loanPurpose: { fontSize: 13, fontFamily: "Inter_400Regular" },
  progressBar: { height: 6, backgroundColor: "#e5e7eb", borderRadius: 3, overflow: "hidden" },
  progressFill: { height: "100%", borderRadius: 3 },
  loanStats: { flexDirection: "row", justifyContent: "space-between" },
  loanStat: { fontSize: 13, fontFamily: "Inter_500Medium" },
  dueDate: { fontSize: 12, fontFamily: "Inter_400Regular" },
  overdueNote: { fontSize: 12, fontFamily: "Inter_600SemiBold" },
  fullRepayBtn: { borderRadius: 12, padding: 14, alignItems: "center", borderWidth: 1 },
  fullRepayText: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
  empty: { paddingTop: 80, alignItems: "center", gap: 12, paddingHorizontal: 32 },
  emptyTitle: { fontSize: 20, fontFamily: "Inter_700Bold" },
  emptyText: { fontSize: 15, fontFamily: "Inter_400Regular", textAlign: "center" },
});
