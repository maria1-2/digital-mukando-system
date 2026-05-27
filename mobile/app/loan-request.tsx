import React, { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useAuth } from "@/context/AuthContext";
import { useGroup } from "@/context/GroupContext";
import { useColors } from "@/hooks/useColors";
import { Badge } from "@/components/Badge";
import { InputField } from "@/components/InputField";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Toast } from "@/components/Toast";

export default function LoanRequestScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { requestLoan, getMemberBalance, interestRate, loans, contributions, getMemberCreditScore, groupSettings } = useGroup();
  const [amount, setAmount] = useState("");
  const [purpose, setPurpose] = useState("");
  const [duration, setDuration] = useState("monthly");
  const [amountError, setAmountError] = useState("");
  const [purposeError, setPurposeError] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingScore, setLoadingScore] = useState(false);
  const [creditScore, setCreditScore] = useState<any>(null);
  const [toast, setToast] = useState({ visible: false, message: "", type: "success" as "success" | "error" });

  const balance = user ? getMemberBalance(user.id) : 0;
  const hasContribution = contributions.some((c: any) => c.memberId === user?.id && c.status === "completed");
  const hasOutstandingLoan = loans.some((l: any) => l.memberId === user?.id && l.status === "approved" && l.amountRepaid < l.totalRepayable);
  const maxLoan = creditScore?.maxBorrowableAmount ?? balance * 2;
  const parsedAmount = parseFloat(amount) || 0;
  const totalRepayable = parsedAmount * (1 + interestRate / 100);

  useEffect(() => {
    let mounted = true;

    async function loadCreditScore() {
      if (!user) return;
      setLoadingScore(true);
      try {
        const result = await getMemberCreditScore(user.id);
        if (mounted) {
          setCreditScore(result);
        }
      } catch {
        if (mounted) {
          setCreditScore(null);
        }
      } finally {
        if (mounted) {
          setLoadingScore(false);
        }
      }
    }

    loadCreditScore();
    return () => {
      mounted = false;
    };
  }, [user?.id]);

  async function handleRequest() {
    let valid = true;
    if (!amount || parsedAmount <= 0) { setAmountError("Enter a valid loan amount"); valid = false; } else if (parsedAmount > maxLoan) { setAmountError(`Max loan is $${Number(maxLoan).toFixed(2)}`); valid = false; } else setAmountError("");
    if (!purpose.trim()) { setPurposeError("Loan purpose is required"); valid = false; } else setPurposeError("");
    if (!valid) return;

    if (!user) return;
    if (user.status === "suspended") { setToast({ visible: true, message: "Suspended accounts cannot request loans.", type: "error" }); return; }
    if (!hasContribution) { setToast({ visible: true, message: "You are not eligible for a loan until you make at least one contribution.", type: "error" }); return; }
    if (hasOutstandingLoan) { setToast({ visible: true, message: "You are not eligible for a new loan while you still have an outstanding loan balance.", type: "error" }); return; }

    setLoading(true);
    try {
      await requestLoan(user.id, user.name, parsedAmount, purpose, duration);
      setToast({ visible: true, message: "Loan request submitted successfully!", type: "success" });
      setTimeout(() => router.replace("/(tabs)"), 1800);
    } catch (error: any) {
      setToast({ visible: true, message: error?.message || "Unable to submit loan request.", type: "error" });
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
          <Text style={[styles.title, { color: colors.foreground }]}>Request Loan</Text>
          <View style={{ width: 22 }} />
        </View>

        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled">
          {/* Eligibility card */}
          <View style={[styles.eligCard, { backgroundColor: colors.secondary, borderColor: colors.primary, borderWidth: 1 }]}>
            <Feather name="info" size={16} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.eligTitle, { color: colors.primary }]}>Loan Eligibility</Text>
              <Text style={[styles.eligText, { color: colors.mutedForeground }]}>Your savings: ${balance} | Max loan: ${Number(maxLoan).toFixed(2)} | Interest: {interestRate}%</Text>
              <Text style={[styles.eligText, { color: colors.mutedForeground }]}>Contribution window: first {groupSettings.contributionWindowMonths ?? 3} month(s) of the session.</Text>
              <Text style={[styles.eligText, { color: colors.mutedForeground }]}>Requires at least 1 completed contribution and no outstanding approved loan balance.</Text>
            </View>
          </View>

          <View style={[styles.scoreCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
            <View style={styles.scoreHeader}>
              <Text style={[styles.summaryTitle, { color: colors.foreground }]}>Your Credit Score</Text>
              {creditScore && <Badge label={`${creditScore.riskLevel} risk`} variant={creditScore.riskLevel === "LOW" ? "success" : creditScore.riskLevel === "MEDIUM" ? "warning" : "error"} />}
            </View>
            {loadingScore ? (
              <Text style={[styles.eligText, { color: colors.mutedForeground }]}>Loading score...</Text>
            ) : creditScore ? (
              <>
                <Text style={[styles.scoreValue, { color: colors.foreground }]}>{creditScore.score}/100</Text>
                <Text style={[styles.eligText, { color: colors.mutedForeground }]}>Recommended loan limit: ${Number(creditScore.maxBorrowableAmount).toFixed(2)}</Text>
                <Text style={[styles.eligText, { color: colors.mutedForeground }]}>{creditScore.reasons[0]}</Text>
              </>
            ) : (
              <Text style={[styles.eligText, { color: colors.mutedForeground }]}>Score unavailable right now.</Text>
            )}
          </View>

          {(!hasContribution || hasOutstandingLoan) && (
            <View style={[styles.warningCard, { backgroundColor: "#fef3c7", borderColor: "#fbbf24" }]}>
              <Feather name="alert-triangle" size={16} color="#f59e0b" />
              <Text style={[styles.warningText, { color: "#92400e" }]}>
                {!hasContribution
                  ? "You need at least one completed contribution before requesting a loan."
                  : "You have an outstanding loan balance that must be fully repaid first."}
              </Text>
            </View>
          )}

          <InputField label="Loan Amount ($)" value={amount} onChangeText={setAmount} placeholder="Enter amount" keyboardType="decimal-pad" leftIcon="dollar-sign" error={amountError} hint={`Maximum: $${Number(maxLoan).toFixed(2)}`} />
          <InputField label="Purpose" value={purpose} onChangeText={setPurpose} placeholder="What is the loan for?" leftIcon="file-text" error={purposeError} />

          <View>
            <Text style={{ marginBottom: 8, color: colors.mutedForeground }}>Duration</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {['daily','weekly','bi-weekly','monthly'].map((opt: string) => (
                <TouchableOpacity
                  key={opt}
                  onPress={() => setDuration(opt)}
                  style={{
                    paddingVertical: 8,
                    paddingHorizontal: 12,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: duration === opt ? colors.primary : colors.border,
                    backgroundColor: duration === opt ? colors.primary + '20' : colors.card,
                  }}
                >
                  <Text style={{ color: duration === opt ? colors.primary : colors.foreground, textTransform: 'capitalize' }}>{opt.replace('-', ' ')}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {parsedAmount > 0 && (
            <View style={[styles.summaryCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.summaryTitle, { color: colors.foreground }]}>Loan Summary</Text>
              <SummaryRow label="Amount Requested" value={`$${parsedAmount.toFixed(2)}`} colors={colors} />
              <SummaryRow label={`Interest (${interestRate}%)`} value={`$${(parsedAmount * interestRate / 100).toFixed(2)}`} colors={colors} />
              <SummaryRow label="Total Repayable" value={`$${totalRepayable.toFixed(2)}`} colors={colors} highlight />
            </View>
          )}

          <PrimaryButton title="Submit Loan Request" onPress={handleRequest} loading={loading} size="lg" disabled={!hasContribution || hasOutstandingLoan} />
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

function SummaryRow({ label, value, colors, highlight }: any) {
  return (
    <View style={[styles.summaryRow, { borderTopColor: colors.border }]}>
      <Text style={[styles.summaryLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <Text style={[styles.summaryValue, { color: highlight ? colors.primary : colors.foreground, fontFamily: highlight ? "Inter_700Bold" : "Inter_600SemiBold" }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingBottom: 16 },
  title: { fontSize: 18, fontFamily: "Inter_700Bold" },
  content: { paddingHorizontal: 20, gap: 16 },
  eligCard: { borderRadius: 14, padding: 14, flexDirection: "row", gap: 10, alignItems: "flex-start" },
  eligTitle: { fontSize: 13, fontFamily: "Inter_600SemiBold" },
  eligText: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 2, lineHeight: 18 },
  warningCard: { borderRadius: 14, padding: 14, flexDirection: "row", gap: 10, alignItems: "center", borderWidth: 1 },
  warningText: { fontSize: 13, fontFamily: "Inter_500Medium", flex: 1 },
  scoreCard: { borderRadius: 14, padding: 14, gap: 8, borderWidth: 1 },
  scoreHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  scoreValue: { fontSize: 34, fontFamily: "Inter_700Bold", letterSpacing: -1 },
  summaryCard: { borderRadius: 14, padding: 16, borderWidth: 1, gap: 2 },
  summaryTitle: { fontSize: 15, fontFamily: "Inter_700Bold", marginBottom: 8 },
  summaryRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, borderTopWidth: 1 },
  summaryLabel: { fontSize: 13, fontFamily: "Inter_400Regular" },
  summaryValue: { fontSize: 13 },
});
