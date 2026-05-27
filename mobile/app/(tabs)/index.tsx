import React, { useEffect } from "react";
import {
  RefreshControl,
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
import { useGroup } from "@/context/GroupContext";
import { useColors } from "@/hooks/useColors";
import { StatCard } from "@/components/StatCard";
import { SectionHeader } from "@/components/SectionHeader";
import { Badge } from "@/components/Badge";

export default function HomeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const {
    getMemberBalance,
    getGroupContributionTotals,
    getMemberContributionTotals,
    getFinancialPools,
    contributions,
    loans,
    groupName,
    contributionAmount,
    contributionCycle,
    interestRate,
    getUnreadCount,
    groupSettings,
    getMemberCreditScore,
    getLoanDefaultPrediction,
  } = useGroup();
  const [refreshing, setRefreshing] = React.useState(false);
  const [creditScore, setCreditScore] = React.useState<any>(null);
  const [loanPrediction, setLoanPrediction] = React.useState<any>(null);

  const balance = user ? getMemberBalance(user.id) : 0;
  const groupContributionTotals = getGroupContributionTotals();
  const memberContributionTotals = user
    ? getMemberContributionTotals(user.id)
    : { count: 0, amount: 0 };
  const financialPools = getFinancialPools();
  const myLoans = loans.filter((l) => l.memberId === user?.id && l.status === "approved");
  const pendingLoan = myLoans.find((l) => l.amountRepaid < l.totalRepayable);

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

  const pendingRemaining = computeDisplayedRemaining(pendingLoan);
  const pendingIsOverdue = !!(pendingLoan && pendingLoan.dueDate && new Date(pendingLoan.dueDate) < new Date());
  const myContribs = contributions.filter((c) => c.memberId === user?.id);
  const unread = user ? getUnreadCount(user.id) : 0;
  const cycleLabel =
    contributionCycle === "bi-weekly"
      ? "Every 2 weeks"
      : contributionCycle.charAt(0).toUpperCase() + contributionCycle.slice(1);
  const sessionStatus = (groupSettings.sessionStatus ?? "active").toLowerCase();
  const sessionStatusLabel = sessionStatus.charAt(0).toUpperCase() + sessionStatus.slice(1);
  const sessionEnd = groupSettings.endDate ? new Date(groupSettings.endDate) : null;
  const today = new Date();
  const daysUntilEnd = sessionEnd ? Math.max(0, Math.ceil((sessionEnd.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))) : null;

  const topPadding = insets.top + (useIsWeb() ? 67 : 0);
  const sharePercentRaw =
    groupContributionTotals.amount > 0
      ? (memberContributionTotals.amount / groupContributionTotals.amount) * 100
      : 0;
  const sharePercent = Math.max(0, Math.min(100, sharePercentRaw));

  async function onRefresh() {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 800);
  }

  useEffect(() => {
    let mounted = true;

    async function loadRiskData() {
      if (!user) return;
      try {
        const score = await getMemberCreditScore(user.id);
        if (mounted) {
          setCreditScore(score);
        }
      } catch {
        if (mounted) {
          setCreditScore(null);
        }
      }

      if (pendingLoan) {
        try {
          const prediction = await getLoanDefaultPrediction(pendingLoan.id);
          if (mounted) {
            setLoanPrediction(prediction);
          }
        } catch {
          if (mounted) {
            setLoanPrediction(null);
          }
        }
      } else if (mounted) {
        setLoanPrediction(null);
      }
    }

    loadRiskData();
    return () => {
      mounted = false;
    };
  }, [user?.id, pendingLoan?.id]);

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={[
        styles.content,
        { paddingTop: topPadding + 16, paddingBottom: insets.bottom + 84 },
      ]}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={colors.primary}
        />
      }
    >
      {/* Greeting header */}
      <View style={styles.greetRow}>
        <View>
          <Text style={[styles.greeting, { color: colors.mutedForeground }]}>Good {getTimeOfDay()},</Text>
          <Text style={[styles.name, { color: colors.foreground }]}>{user?.name?.split(" ")[0]} 👋</Text>
        </View>
        <View style={styles.greetRight}>
          <TouchableOpacity
            onPress={() => router.push("/notifications")}
            style={[styles.notifBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            activeOpacity={0.7}
          >
            <Feather name="bell" size={20} color={colors.foreground} />
            {unread > 0 && (
              <View style={[styles.badge, { backgroundColor: colors.destructive }]}>
                <Text style={styles.badgeText}>{unread}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {/* Balance card */}
      <View style={[styles.balanceCard, { backgroundColor: colors.primary }]}>
        <View style={styles.balanceTop}>
          <Text style={styles.balanceLabel}>Savings Balance</Text>
          <View style={[styles.groupPill, { backgroundColor: "rgba(255,255,255,0.2)" }]}>
            <Text style={styles.groupPillText}>{groupName}</Text>
          </View>
        </View>
        <Text style={styles.balanceAmount}>${balance.toLocaleString()}</Text>
        <View style={styles.balanceBottom}>
          <View style={styles.balanceStat}>
            <Feather name="trending-up" size={14} color="rgba(255,255,255,0.7)" />
            <Text style={styles.balanceStatText}>My contributions: {memberContributionTotals.count}</Text>
          </View>
          <View style={[styles.divider, { backgroundColor: "rgba(255,255,255,0.3)" }]} />
          <View style={styles.balanceStat}>
            <Feather name="users" size={14} color="rgba(255,255,255,0.7)" />
            <Text style={styles.balanceStatText}>
              Group total: ${groupContributionTotals.amount.toLocaleString()}
            </Text>
          </View>
        </View>
      </View>

      <View style={[styles.groupDetailsCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
        <Text style={[styles.groupDetailsTitle, { color: colors.foreground }]}>Group Details</Text>
        <View style={styles.groupDetailsRow}>
          <Text style={[styles.groupDetailsLabel, { color: colors.mutedForeground }]}>Contribution cycle</Text>
          <Text style={[styles.groupDetailsValue, { color: colors.foreground }]}>{cycleLabel}</Text>
        </View>
        <View style={styles.groupDetailsRow}>
          <Text style={[styles.groupDetailsLabel, { color: colors.mutedForeground }]}>Contribution amount</Text>
          <Text style={[styles.groupDetailsValue, { color: colors.foreground }]}>
            ${contributionAmount.toLocaleString()}
          </Text>
        </View>
        <View style={styles.groupDetailsRow}>
          <Text style={[styles.groupDetailsLabel, { color: colors.mutedForeground }]}>Loan interest rate</Text>
          <Text style={[styles.groupDetailsValue, { color: colors.foreground }]}>{interestRate}%</Text>
        </View>
        <View style={styles.groupDetailsRow}>
          <Text style={[styles.groupDetailsLabel, { color: colors.mutedForeground }]}>Contribution pool</Text>
          <Text style={[styles.groupDetailsValue, { color: colors.foreground }]}>
            ${financialPools.contributionTotal.toLocaleString()}
          </Text>
        </View>
        <View style={styles.groupDetailsRow}>
          <Text style={[styles.groupDetailsLabel, { color: colors.mutedForeground }]}>Money at hand</Text>
          <Text style={[styles.groupDetailsValue, { color: colors.foreground }]}>
            ${financialPools.moneyAtHand.toLocaleString()}
          </Text>
        </View>
        <View style={styles.groupDetailsRow}>
          <Text style={[styles.groupDetailsLabel, { color: colors.mutedForeground }]}>Investment pool</Text>
          <Text style={[styles.groupDetailsValue, { color: colors.foreground }]}>
            ${financialPools.investmentPoolAvailable.toLocaleString()}
          </Text>
        </View>
        <View style={styles.groupDetailsRow}>
          <Text style={[styles.groupDetailsLabel, { color: colors.mutedForeground }]}>Interest collected</Text>
          <Text style={[styles.groupDetailsValue, { color: colors.foreground }]}>
            ${financialPools.interestCollected.toLocaleString()}
          </Text>
        </View>
        <View style={styles.groupDetailsRow}>
          <Text style={[styles.groupDetailsLabel, { color: colors.mutedForeground }]}>Investment capital allocated</Text>
          <Text style={[styles.groupDetailsValue, { color: colors.foreground }]}>
            ${financialPools.investmentCapitalAllocated.toLocaleString()}
          </Text>
        </View>
      </View>

      <View style={[styles.sessionCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
        <View style={styles.sessionTopRow}>
          <Text style={[styles.groupDetailsTitle, { color: colors.foreground }]}>Session</Text>
          <Badge
            label={sessionStatusLabel}
            variant={sessionStatus === "active" ? "success" : sessionStatus === "closed" ? "error" : sessionStatus === "suspended" ? "warning" : "info"}
          />
        </View>
        <Text style={[styles.sessionRange, { color: colors.mutedForeground }]}>Start: {groupSettings.startDate || "Not set"} • End: {groupSettings.endDate || "Not set"}</Text>
        {daysUntilEnd !== null && sessionStatus === "active" && (
          <Text style={[styles.sessionRange, { color: colors.primary }]}>{daysUntilEnd} day{daysUntilEnd === 1 ? "" : "s"} left in this session</Text>
        )}
        {groupSettings.sessionNotes ? (
          <Text style={[styles.sessionNotes, { color: colors.mutedForeground }]}>{groupSettings.sessionNotes}</Text>
        ) : null}
        {sessionStatus === "closed" && (
          <Text style={[styles.sessionRange, { color: colors.destructive }]}>This session is closed. Settlement is available in Admin.</Text>
        )}
      </View>

      <View style={[styles.riskCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
        <View style={styles.sessionTopRow}>
          <Text style={[styles.groupDetailsTitle, { color: colors.foreground }]}>Credit & Loan Health</Text>
          {creditScore ? <Badge label={`${creditScore.score}/100`} variant={creditScore.riskLevel === "LOW" ? "success" : creditScore.riskLevel === "MEDIUM" ? "warning" : "error"} /> : null}
        </View>
        {creditScore ? (
          <>
            <Text style={[styles.sessionRange, { color: colors.mutedForeground }]}>Recommended loan limit: ${Number(creditScore.maxBorrowableAmount).toFixed(2)}</Text>
            <Text style={[styles.sessionRange, { color: colors.mutedForeground }]}>{creditScore.reasons[0]}</Text>
          </>
        ) : (
          <Text style={[styles.sessionRange, { color: colors.mutedForeground }]}>Credit score loading...</Text>
        )}
        {pendingLoan && loanPrediction && (
          <>
            <View style={[styles.loanHealthPill, { backgroundColor: loanPrediction.riskLevel === "CRITICAL" ? "#fee2e2" : loanPrediction.riskLevel === "HIGH" ? "#fef3c7" : colors.secondary }]}> 
              <Text style={[styles.loanHealthText, { color: loanPrediction.riskLevel === "CRITICAL" ? "#991b1b" : loanPrediction.riskLevel === "HIGH" ? "#92400e" : colors.primary }]}>Loan risk: {loanPrediction.riskLevel} ({loanPrediction.probability}%)</Text>
            </View>
            <Text style={[styles.sessionRange, { color: colors.mutedForeground }]}>Predicted by the current repayment pattern and loan size.</Text>
          </>
        )}
      </View>

      {/* Quick actions */}
      <View style={styles.quickActions}>
        <QuickAction
          icon="dollar-sign"
          label="Contribute"
          color={colors.primary}
          bg={colors.secondary}
          onPress={() => router.push("/contribute")}
        />
        <QuickAction
          icon="credit-card"
          label="Request Loan"
          color="#7c3aed"
          bg="#ede9fe"
          onPress={() => router.push("/loan-request")}
        />
        <QuickAction
          icon="refresh-cw"
          label="Repay"
          color="#0891b2"
          bg="#e0f2fe"
          onPress={() => router.push("/repay")}
        />
        <QuickAction
          icon="bar-chart-2"
          label="Statements"
          color={colors.accent}
          bg="#fef9e7"
          onPress={() => router.push("/statements")}
        />
        <QuickAction
          icon="message-circle"
          label="Chat"
          color={colors.primary}
          bg="#ecfdf5"
          onPress={() => router.push("/chat")}
        />
      </View>

      {/* Loan status */}
      {pendingLoan && (
        <View
          style={[
            styles.loanAlert,
            pendingIsOverdue
              ? { backgroundColor: "#fff1f2", borderColor: "#fecaca", borderWidth: 1 }
              : { backgroundColor: "#fff8e1", borderColor: "#fbbf24", borderWidth: 1 },
          ]}
        >
          <Feather name="alert-circle" size={18} color={pendingIsOverdue ? "#b91c1c" : "#f59e0b"} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.loanAlertTitle, { color: pendingIsOverdue ? "#7f1d1d" : "#92400e" }]}>Active Loan</Text>
            <Text style={[styles.loanAlertText, { color: pendingIsOverdue ? "#7f1d1d" : "#92400e" }]}> 
              ${pendingRemaining.toFixed(2)} remaining - due {pendingLoan.dueDate}
            </Text>
          </View>
          <TouchableOpacity onPress={() => router.push("/repay")} activeOpacity={0.7}>
            <Text style={{ color: pendingIsOverdue ? "#7f1d1d" : "#0d6e4a", fontFamily: "Inter_600SemiBold", fontSize: 13 }}>Repay</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Stats row */}
      <SectionHeader title="Your Overview" />
      <View style={styles.statsGrid}>
        <StatCard
          title="Group Contributions"
          value={`$${groupContributionTotals.amount.toLocaleString()}`}
          icon="archive"
          subtitle={`${groupContributionTotals.count} payments recorded`}
          trend="up"
        />
        <StatCard
          title="My Contributions"
          value={`$${memberContributionTotals.amount.toLocaleString()}`}
          icon="check-circle"
          iconColor="#22c55e"
          iconBg="#dcfce7"
          subtitle={`${memberContributionTotals.count} payments by you`}
        />
      </View>

      {/* Group vs me */}
      <View style={[styles.groupVsMeCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={styles.groupVsMeTopRow}>
          <Text style={[styles.groupVsMeTitle, { color: colors.foreground }]}>Group vs Me</Text>
          <Text style={[styles.groupVsMePercent, { color: colors.primary }]}>{sharePercent.toFixed(1)}%</Text>
        </View>
        <Text style={[styles.groupVsMeSub, { color: colors.mutedForeground }]}>Your share of total group contributions</Text>
        <View style={[styles.progressTrack, { backgroundColor: colors.secondary }]}> 
          <View
            style={[
              styles.progressFill,
              { backgroundColor: colors.primary, width: `${sharePercent}%` },
            ]}
          />
        </View>
        <View style={styles.groupVsMeMetaRow}>
          <Text style={[styles.groupVsMeMetaText, { color: colors.mutedForeground }]}>You: ${memberContributionTotals.amount.toLocaleString()}</Text>
          <Text style={[styles.groupVsMeMetaText, { color: colors.mutedForeground }]}>Group: ${groupContributionTotals.amount.toLocaleString()}</Text>
        </View>
      </View>

      {/* Recent contributions */}
      <SectionHeader title="Recent Activity" onSeeAll={() => router.push("/statements")} />
      <View style={[styles.activityCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
        {myContribs
          .slice(0, 4)
          .map((c) => (
            <View key={c.id} style={[styles.activityRow, { borderBottomColor: colors.border }]}> 
              <View
                style={[
                  styles.activityIcon,
                  {
                    backgroundColor:
                      c.status === "completed" ? "#dcfce7" : "#fef3c7",
                  },
                ]}
              >
                <Feather
                  name={c.status === "completed" ? "check" : "clock"}
                  size={14}
                  color={c.status === "completed" ? "#166534" : "#92400e"}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.activityTitle, { color: colors.foreground }]}>{c.month}</Text>
                <Text style={[styles.activitySub, { color: colors.mutedForeground }]}>{c.receiptNumber}</Text>
              </View>
              <View style={{ alignItems: "flex-end", gap: 4 }}>
                <Text style={[styles.activityAmount, { color: colors.primary }]}>+${c.amount}</Text>
                <Badge
                  label={c.status}
                  variant={c.status === "completed" ? "success" : "warning"}
                />
              </View>
            </View>
          ))}
        {myContribs.length === 0 && (
          <View style={styles.emptyActivity}>
            <Feather name="inbox" size={24} color={colors.mutedForeground} />
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No contributions yet</Text>
          </View>
        )}
      </View>
    </ScrollView>
  );
}

function QuickAction({
  icon,
  label,
  color,
  bg,
  onPress,
}: {
  icon: string;
  label: string;
  color: string;
  bg: string;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.8} style={styles.quickItem}>
      <View style={[styles.quickIcon, { backgroundColor: bg }]}> 
        <Feather name={icon as any} size={22} color={color} />
      </View>
      <Text style={[styles.quickLabel, { color: "#374151" }]}>{label}</Text>
    </TouchableOpacity>
  );
}

function getTimeOfDay() {
  const h = new Date().getHours();
  if (h < 12) return "morning";
  if (h < 17) return "afternoon";
  return "evening";
}

function useIsWeb() {
  const { Platform } = require("react-native");
  return Platform.OS === "web";
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 20, gap: 20 },
  greetRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  greeting: { fontSize: 14, fontFamily: "Inter_400Regular" },
  name: { fontSize: 22, fontFamily: "Inter_700Bold", letterSpacing: -0.4 },
  greetRight: { flexDirection: "row", gap: 10 },
  notifBtn: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    position: "relative",
  },
  badge: {
    position: "absolute",
    top: -4,
    right: -4,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: "#fff", fontSize: 10, fontFamily: "Inter_700Bold" },
  balanceCard: { borderRadius: 20, padding: 22, gap: 8 },
  balanceTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  balanceLabel: { color: "rgba(255,255,255,0.8)", fontSize: 14, fontFamily: "Inter_500Medium" },
  groupPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
  groupPillText: { color: "#fff", fontSize: 11, fontFamily: "Inter_500Medium" },
  balanceAmount: { color: "#fff", fontSize: 40, fontFamily: "Inter_700Bold", letterSpacing: -1 },
  balanceBottom: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 4 },
  balanceStat: { flexDirection: "row", alignItems: "center", gap: 6 },
  balanceStatText: { color: "rgba(255,255,255,0.7)", fontSize: 13, fontFamily: "Inter_400Regular" },
  divider: { width: 1, height: 14 },
  quickActions: { flexDirection: "row", justifyContent: "space-between" },
  groupDetailsCard: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 8 },
  groupDetailsTitle: { fontSize: 14, fontFamily: "Inter_700Bold" },
  groupDetailsRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  groupDetailsLabel: { fontSize: 12, fontFamily: "Inter_400Regular" },
  groupDetailsValue: { fontSize: 12, fontFamily: "Inter_600SemiBold" },
  sessionCard: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 8 },
  sessionTopRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sessionRange: { fontSize: 12, fontFamily: "Inter_500Medium" },
  sessionNotes: { fontSize: 12, fontFamily: "Inter_400Regular", lineHeight: 16 },
  riskCard: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 8 },
  loanHealthPill: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8, alignSelf: "flex-start" },
  loanHealthText: { fontSize: 12, fontFamily: "Inter_700Bold" },
  quickItem: { alignItems: "center", gap: 8, flex: 1 },
  quickIcon: { width: 58, height: 58, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  quickLabel: { fontSize: 12, fontFamily: "Inter_500Medium", textAlign: "center" },
  loanAlert: { borderRadius: 14, padding: 14, flexDirection: "row", gap: 10, alignItems: "center" },
  loanAlertTitle: { fontSize: 13, fontFamily: "Inter_600SemiBold" },
  loanAlertText: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 2 },
  statsGrid: { flexDirection: "row", gap: 12 },
  groupVsMeCard: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 8 },
  groupVsMeTopRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  groupVsMeTitle: { fontSize: 14, fontFamily: "Inter_700Bold" },
  groupVsMePercent: { fontSize: 16, fontFamily: "Inter_700Bold" },
  groupVsMeSub: { fontSize: 12, fontFamily: "Inter_400Regular" },
  progressTrack: { width: "100%", height: 8, borderRadius: 999, overflow: "hidden" },
  progressFill: { height: "100%", borderRadius: 999 },
  groupVsMeMetaRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  groupVsMeMetaText: { fontSize: 12, fontFamily: "Inter_500Medium" },
  activityCard: { borderRadius: 16, borderWidth: 1, overflow: "hidden" },
  activityRow: { flexDirection: "row", alignItems: "center", padding: 14, gap: 12, borderBottomWidth: 1 },
  activityIcon: { width: 34, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  activityTitle: { fontSize: 14, fontFamily: "Inter_500Medium" },
  activitySub: { fontSize: 12, fontFamily: "Inter_400Regular" },
  activityAmount: { fontSize: 14, fontFamily: "Inter_700Bold" },
  emptyActivity: { padding: 24, alignItems: "center", gap: 8 },
  emptyText: { fontSize: 14, fontFamily: "Inter_400Regular" },
});
