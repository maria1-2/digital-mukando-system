import React, { useState } from "react";
import { Alert, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import DateTimePicker, { DateTimePickerEvent } from "@react-native-community/datetimepicker";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { useAuth } from "@/context/AuthContext";
import { useGroup } from "@/context/GroupContext";
import { useColors } from "@/hooks/useColors";
import { Badge } from "@/components/Badge";
import { PrimaryButton } from "@/components/PrimaryButton";
import { StatCard } from "@/components/StatCard";

type Tab = "members" | "loans" | "investments" | "settings" | "proceeds";

export default function AdminScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user, authenticatedRequest, getApiBaseUrl, getAccessToken } = useAuth();
  const { members, loans, investments, groupSettings, approveLoan, rejectLoan, updateMemberStatus, updateMemberRole, addInvestmentRecord, completeInvestmentProject, updateGroupSettings, getFinancialPools, calculateProceeds, distributeShares, shareDistributions } = useGroup();
  const [activeTab, setActiveTab] = useState<Tab>("members");
  const [showInvestmentModal, setShowInvestmentModal] = useState(false);
  const [showCompleteModal, setShowCompleteModal] = useState(false);
  const [selectedInvestmentId, setSelectedInvestmentId] = useState<string | null>(null);
  const [proceedsCalculation, setProceedsCalculation] = useState<any>(null);
  const [loadingProceeds, setLoadingProceeds] = useState(false);
  const [downloadingSummary, setDownloadingSummary] = useState(false);
  const [proceedsError, setProceedsError] = useState<string | null>(null);
  const [investForm, setInvestForm] = useState({ projectName: "", budgetedCapital: "", estimatedProfit: "", category: "General", targetCompletionDate: "", notes: "" });
  const [showTargetDatePicker, setShowTargetDatePicker] = useState(false);
  const [targetDateValue, setTargetDateValue] = useState(new Date());
  const [settingsForm, setSettingsForm] = useState({
    groupName: groupSettings.groupName,
    contributionAmount: String(groupSettings.contributionAmount),
    contributionCycle: groupSettings.contributionCycle,
    interestRate: String(groupSettings.interestRate),
  });
  const [completeForm, setCompleteForm] = useState({ actualRevenue: "", actualExpenses: "", completionNotes: "" });
  const [saving, setSaving] = useState(false);

  function formatMoney(value: number | null | undefined) {
    return `$${Number(value ?? 0).toFixed(2)}`;
  }

  function formatFilenameDate(value: string) {
    return value.replace(/:/g, "-");
  }

  async function handleDownloadCycleSummary() {
    setDownloadingSummary(true);
    try {
      const apiBaseUrl = getApiBaseUrl();
      const token = await getAccessToken();
      const pdfUrl = `${apiBaseUrl}/proceeds/summary/pdf/`;

      if (Platform.OS === "web") {
        const response = await authenticatedRequest("/proceeds/summary/pdf/", { method: "GET" });
        if (!response.ok) {
          const message = await response.text();
          throw new Error(message || "Unable to download PDF summary.");
        }

        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = `cycle_summary_${formatFilenameDate(new Date().toISOString())}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(objectUrl);
        return;
      }

      if (!token) {
        throw new Error("You must be logged in to download the summary.");
      }

      const filename = `cycle_summary_${formatFilenameDate(new Date().toISOString())}.pdf`;
      const fileUri = `${FileSystem.cacheDirectory}${filename}`;
      const result = await FileSystem.downloadAsync(pdfUrl, fileUri, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(result.uri, {
          mimeType: "application/pdf",
          dialogTitle: "Download cycle summary",
          UTI: "com.adobe.pdf",
        });
      } else {
        Alert.alert("Saved", `PDF saved to ${result.uri}`);
      }
    } catch (error: any) {
      Alert.alert("Download Error", error?.message || "Unable to download cycle summary PDF.");
    } finally {
      setDownloadingSummary(false);
    }
  }

  if (!user || user.role !== "admin") {
    return (
      <View style={[styles.centered, { backgroundColor: colors.background }]}>
        <Feather name="shield-off" size={48} color={colors.mutedForeground} />
        <Text style={[styles.noAccess, { color: colors.mutedForeground }]}>Admin access required</Text>
      </View>
    );
  }

  const pendingLoans = loans.filter((l) => l.status === "pending");
  const totalPortfolio = members.reduce((s, m) => s + m.balance, 0);
  const activeProjectsCount = investments.filter((inv) => inv.status === "active").length;
  const completedProjectsCount = investments.filter((inv) => inv.status === "complete").length;
  const totalEstimatedProfit = investments.reduce((sum, inv) => sum + inv.estimatedProfit, 0);
  const totalActualProfit = investments.reduce((sum, inv) => sum + (inv.actualProfit ?? 0), 0);
  const financialPools = getFinancialPools();
  const distributedSharesTotal = shareDistributions.reduce((sum, dist) => sum + dist.shareAmount, 0);

  function formatDate(date: Date) {
    return date.toISOString().split("T")[0];
  }

  function openTargetDatePicker() {
    const baseDate = investForm.targetCompletionDate
      ? new Date(`${investForm.targetCompletionDate}T00:00:00`)
      : new Date();
    setTargetDateValue(baseDate);
    setShowTargetDatePicker(true);
  }

  function handleTargetDateChange(event: DateTimePickerEvent, selectedDate?: Date) {
    if (Platform.OS === "android") {
      setShowTargetDatePicker(false);
    }

    if (event.type !== "set" || !selectedDate) {
      return;
    }

    setTargetDateValue(selectedDate);
    setInvestForm((f) => ({ ...f, targetCompletionDate: formatDate(selectedDate) }));
  }

  async function handleSaveInvestment() {
    const parsedBudgetedCapital = parseFloat(investForm.budgetedCapital);
    const parsedEstimatedProfit = parseFloat(investForm.estimatedProfit);

    if (!investForm.projectName || !Number.isFinite(parsedBudgetedCapital) || parsedBudgetedCapital <= 0 || !Number.isFinite(parsedEstimatedProfit) || parsedEstimatedProfit <= 0) {
      Alert.alert("Error", "Project name, budgeted capital, and estimated profit are required.");
      return;
    }

    if (parsedBudgetedCapital > financialPools.investmentPoolAvailable) {
      Alert.alert(
        "Insufficient investment pool",
        `Budgeted capital exceeds available amount. Requested: $${parsedBudgetedCapital.toLocaleString()} | Available: $${financialPools.investmentPoolAvailable.toLocaleString()}`,
      );
      return;
    }

    if (investForm.targetCompletionDate) {
      const selectedTargetDate = new Date(`${investForm.targetCompletionDate}T00:00:00`);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (selectedTargetDate < today) {
        Alert.alert("Invalid date", "Target completion date cannot be earlier than today.");
        return;
      }
    }

    setSaving(true);
    try {
      await addInvestmentRecord({
        projectName: investForm.projectName.trim(),
        category: investForm.category.trim() || "General",
        budgetedCapital: parsedBudgetedCapital,
        estimatedProfit: parsedEstimatedProfit,
        targetCompletionDate: investForm.targetCompletionDate || undefined,
        enteredBy: user?.name ?? "Unknown Admin",
        notes: investForm.notes || undefined,
      });
      setShowInvestmentModal(false);
      setInvestForm({ projectName: "", budgetedCapital: "", estimatedProfit: "", category: "General", targetCompletionDate: "", notes: "" });
    } catch (error: any) {
      const message = error?.message || "An unexpected error occurred.";
      Alert.alert(
        "Unable to save investment",
        message.includes("Unable to create investment project") || message.includes("An unexpected error occurred.")
          ? `Budgeted capital exceeds investment pool. Requested: $${parsedBudgetedCapital.toLocaleString()} | Available: $${financialPools.investmentPoolAvailable.toLocaleString()}`
          : message,
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveGroupSettings() {
    if (!settingsForm.groupName.trim()) {
      Alert.alert("Invalid settings", "Group name is required.");
      return;
    }

    const parsedContributionAmount = parseFloat(settingsForm.contributionAmount);
    const parsedInterestRate = parseFloat(settingsForm.interestRate);
    if (!Number.isFinite(parsedContributionAmount) || parsedContributionAmount <= 0) {
      Alert.alert("Invalid settings", "Contribution amount must be greater than 0.");
      return;
    }

    if (!Number.isFinite(parsedInterestRate) || parsedInterestRate < 0 || parsedInterestRate > 100) {
      Alert.alert("Invalid settings", "Interest rate must be between 0 and 100.");
      return;
    }

    setSaving(true);
    try {
      await updateGroupSettings({
        groupName: settingsForm.groupName.trim(),
        contributionAmount: parsedContributionAmount,
        contributionCycle: settingsForm.contributionCycle,
        interestRate: parsedInterestRate,
      });
      Alert.alert("Saved", "Group settings have been updated.");
    } catch (error: any) {
      Alert.alert("Unable to update group settings", error?.message || "An unexpected error occurred.");
    } finally {
      setSaving(false);
    }
  }

  function openCompleteModal(investmentId: string) {
    setSelectedInvestmentId(investmentId);
    setCompleteForm({ actualRevenue: "", actualExpenses: "", completionNotes: "" });
    setShowCompleteModal(true);
  }

  async function handleCompleteInvestment() {
    if (!selectedInvestmentId) return;
    if (!completeForm.actualRevenue || !completeForm.actualExpenses) {
      Alert.alert("Error", "Actual revenue and actual expenses are required to complete a project.");
      return;
    }

    setSaving(true);
    try {
      await completeInvestmentProject(selectedInvestmentId, {
        actualRevenue: parseFloat(completeForm.actualRevenue),
        actualExpenses: parseFloat(completeForm.actualExpenses),
        completionNotes: completeForm.completionNotes || undefined,
      });
      setShowCompleteModal(false);
      setSelectedInvestmentId(null);
    } catch (error: any) {
      Alert.alert("Unable to complete investment", error?.message || "An unexpected error occurred.");
    } finally {
      setSaving(false);
    }
  }

  async function handleApproveLoan(loanId: string) {
    try {
      await approveLoan(loanId);
    } catch (error: any) {
      Alert.alert("Unable to approve loan", error?.message || "An unexpected error occurred.");
    }
  }

  async function handleRejectLoan(loanId: string) {
    try {
      await rejectLoan(loanId);
    } catch (error: any) {
      Alert.alert("Unable to reject loan", error?.message || "An unexpected error occurred.");
    }
  }

  async function handleCalculateProceeds() {
    setLoadingProceeds(true);
    setProceedsError(null);
    try {
      const result = await calculateProceeds();
      setProceedsCalculation(result);
    } catch (error: any) {
      const message = error?.message || "Unable to calculate proceeds.";
      setProceedsError(message);
      Alert.alert("Calculation Error", message);
    } finally {
      setLoadingProceeds(false);
    }
  }

  async function handleDistributeShares() {
    if (!proceedsCalculation) {
      Alert.alert("Error", "Please calculate proceeds first.");
      return;
    }

    Alert.alert("Confirm Distribution", `Distribute ${formatMoney(proceedsCalculation.sharePerMember)} to each active member and automatically repay outstanding loans?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Distribute",
        onPress: async () => {
          setLoadingProceeds(true);
          try {
            await distributeShares();
            setProceedsCalculation(null);
            Alert.alert("Success", "Shares distributed and loans repaid successfully.");
          } catch (error: any) {
            Alert.alert("Distribution Error", error?.message || "Unable to distribute shares.");
          } finally {
            setLoadingProceeds(false);
          }
        },
      },
    ]);
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={[styles.content, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 84 }]} showsVerticalScrollIndicator={false}>
        <Text style={[styles.pageTitle, { color: colors.foreground }]}>Admin Panel</Text>

        {/* Stats */}
        <View style={styles.statsGrid}>
          <StatCard title="Members" value={`${members.length}`} icon="users" iconColor={colors.primary} iconBg={colors.secondary} />
          <StatCard title="Contribution Pool" value={`$${financialPools.contributionTotal.toLocaleString()}`} icon="briefcase" iconColor="#7c3aed" iconBg="#ede9fe" />
        </View>
        <View style={styles.statsGrid}>
          <StatCard title="Money at Hand" value={`$${financialPools.moneyAtHand.toLocaleString()}`} icon="clock" iconColor="#f59e0b" iconBg="#fef3c7" />
          <StatCard title="Investment Pool" value={`$${financialPools.investmentPoolAvailable.toLocaleString()}`} icon="credit-card" iconColor="#0891b2" iconBg="#e0f2fe" />
        </View>
        <View style={[styles.investSummaryCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
          <View style={styles.investSummaryHeader}>
            <Text style={[styles.investSummaryTitle, { color: colors.foreground }]}>Pool Breakdown</Text>
            <Feather name="dollar-sign" size={16} color={colors.primary} />
          </View>
          <View style={styles.investSummaryStatsRow}>
            <Text style={[styles.investSummaryStat, { color: colors.mutedForeground }]}>Interest collected: <Text style={[styles.investSummaryValue, { color: colors.foreground }]}>{`$${financialPools.interestCollected.toLocaleString()}`}</Text></Text>
            <Text style={[styles.investSummaryStat, { color: colors.mutedForeground }]}>Allocated: <Text style={[styles.investSummaryValue, { color: colors.foreground }]}>{`$${financialPools.investmentCapitalAllocated.toLocaleString()}`}</Text></Text>
          </View>
          <View style={styles.investSummaryStatsRow}>
            <Text style={[styles.investSummaryStat, { color: colors.mutedForeground }]}>Distributed: <Text style={[styles.investSummaryValue, { color: colors.foreground }]}>{`$${distributedSharesTotal.toLocaleString()}`}</Text></Text>
            <Text style={[styles.investSummaryStat, { color: colors.mutedForeground }]}>Remaining: <Text style={[styles.investSummaryValue, { color: colors.foreground }]}>{`$${financialPools.moneyAtHand.toLocaleString()}`}</Text></Text>
          </View>
        </View>

        <View style={[styles.investSummaryCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
          <View style={styles.investSummaryHeader}>
            <Text style={[styles.investSummaryTitle, { color: colors.foreground }]}>Investment Summary</Text>
            <Feather name="pie-chart" size={16} color={colors.primary} />
          </View>
          <View style={styles.investSummaryStatsRow}>
            <Text style={[styles.investSummaryStat, { color: colors.mutedForeground }]}>Active: <Text style={[styles.investSummaryValue, { color: colors.foreground }]}>{activeProjectsCount}</Text></Text>
            <Text style={[styles.investSummaryStat, { color: colors.mutedForeground }]}>Completed: <Text style={[styles.investSummaryValue, { color: colors.foreground }]}>{completedProjectsCount}</Text></Text>
          </View>
          <Text style={[styles.investSummaryProfit, { color: colors.mutedForeground }]}>Estimated vs Actual: <Text style={[styles.investSummaryValue, { color: colors.foreground }]}>${totalEstimatedProfit.toLocaleString()} vs ${totalActualProfit.toLocaleString()}</Text></Text>
        </View>

        {/* Tabs */}
        <View style={[styles.tabs, { backgroundColor: colors.muted }]}>
          {(["members", "loans", "investments", "settings", "proceeds"] as Tab[]).map((t) => (
            <TouchableOpacity
              key={t}
              onPress={() => setActiveTab(t)}
              style={[styles.tab, activeTab === t && { backgroundColor: colors.card, shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 4, elevation: 2 }]}
              activeOpacity={0.7}
            >
              <Text style={[styles.tabText, { color: activeTab === t ? colors.primary : colors.mutedForeground }]}>
                {t.charAt(0).toUpperCase() + t.slice(1)}
                {t === "loans" && pendingLoans.length > 0 && ` (${pendingLoans.length})`}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Members tab */}
        {activeTab === "members" && (
          <View style={styles.list}>
            {members.map((m) => (
              <View key={m.id} style={[styles.memberCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={[styles.memberAvatar, { backgroundColor: m.status === "suspended" ? colors.muted : colors.secondary }]}>
                  <Text style={[styles.memberInitials, { color: m.status === "suspended" ? colors.mutedForeground : colors.primary }]}>
                    {m.name.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.memberName, { color: colors.foreground }]}>{m.name}</Text>
                  <Text style={[styles.memberEmail, { color: colors.mutedForeground }]}>{m.email}</Text>
                  <View style={styles.memberBadges}>
                    <Badge label={m.role} variant={m.role === "admin" ? "info" : "neutral"} />
                    <Badge label={m.status} variant={m.status === "active" ? "success" : "error"} />
                  </View>
                  <Text style={[styles.memberBalance, { color: colors.primary }]}>Balance: ${m.balance}</Text>
                </View>
                <View style={styles.memberActions}>
                  <TouchableOpacity
                    onPress={() => {
                      Alert.alert("Change Status", `${m.status === "active" ? "Suspend" : "Activate"} ${m.name}?`, [
                        { text: "Cancel", style: "cancel" },
                        { text: "Confirm", onPress: () => updateMemberStatus(m.id, m.status === "active" ? "suspended" : "active") },
                      ]);
                    }}
                    style={[styles.actionBtn, { backgroundColor: m.status === "active" ? "#fee2e2" : "#dcfce7" }]}
                    activeOpacity={0.7}
                  >
                    <Feather name={m.status === "active" ? "user-x" : "user-check"} size={14} color={m.status === "active" ? colors.destructive : "#166534"} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => {
                      Alert.alert("Change Role", `Set ${m.name} as ${m.role === "member" ? "admin" : "member"}?`, [
                        { text: "Cancel", style: "cancel" },
                        { text: "Confirm", onPress: () => updateMemberRole(m.id, m.role === "member" ? "admin" : "member") },
                      ]);
                    }}
                    style={[styles.actionBtn, { backgroundColor: colors.secondary }]}
                    activeOpacity={0.7}
                  >
                    <Feather name="shield" size={14} color={colors.primary} />
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* Loans tab */}
        {activeTab === "loans" && (
          <View style={styles.list}>
            {loans.map((loan) => (
              <View key={loan.id} style={[styles.loanCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={styles.loanHeader}>
                  <View>
                    <Text style={[styles.loanMember, { color: colors.foreground }]}>{loan.memberName}</Text>
                    <Text style={[styles.loanPurpose, { color: colors.mutedForeground }]}>{loan.purpose}</Text>
                  </View>
                  <Badge label={loan.status} variant={loan.status === "approved" ? "success" : loan.status === "pending" ? "warning" : loan.status === "rejected" ? "error" : "neutral"} />
                </View>
                <View style={styles.loanDetails}>
                  <View style={styles.loanStat}>
                    <Text style={[styles.loanStatLabel, { color: colors.mutedForeground }]}>Requested</Text>
                    <Text style={[styles.loanStatValue, { color: colors.foreground }]}>${loan.amount}</Text>
                  </View>
                  <View style={styles.loanStat}>
                    <Text style={[styles.loanStatLabel, { color: colors.mutedForeground }]}>Interest</Text>
                    <Text style={[styles.loanStatValue, { color: colors.foreground }]}>{loan.interestRate}%</Text>
                  </View>
                  <View style={styles.loanStat}>
                    <Text style={[styles.loanStatLabel, { color: colors.mutedForeground }]}>Total</Text>
                    <Text style={[styles.loanStatValue, { color: colors.foreground }]}>${loan.totalRepayable}</Text>
                  </View>
                  <View style={styles.loanStat}>
                    <Text style={[styles.loanStatLabel, { color: colors.mutedForeground }]}>Repaid</Text>
                    <Text style={[styles.loanStatValue, { color: colors.primary }]}>${loan.amountRepaid}</Text>
                  </View>
                </View>
                {loan.status === "pending" && (
                  <View style={styles.loanActionsRow}>
                    <PrimaryButton title="Approve" onPress={() => void handleApproveLoan(loan.id)} variant="primary" size="sm" style={{ flex: 1 }} />
                    <PrimaryButton title="Reject" onPress={() => void handleRejectLoan(loan.id)} variant="danger" size="sm" style={{ flex: 1 }} />
                  </View>
                )}
              </View>
            ))}
          </View>
        )}

        {/* Investments tab */}
        {activeTab === "investments" && (
          <View style={styles.list}>
            <PrimaryButton title="Add Investment Project" onPress={() => setShowInvestmentModal(true)} style={{ marginBottom: 4 }} />
            {investments.map((inv) => (
              <View key={inv.id} style={[styles.investCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                <View style={styles.investHeader}>
                  <Text style={[styles.investMonth, { color: colors.foreground }]}>{inv.projectName}</Text>
                  <Badge label={inv.status} variant={inv.status === "complete" ? "success" : "warning"} />
                </View>
                <View style={styles.investMetaRow}>
                  <Text style={[styles.investMetaText, { color: colors.mutedForeground }]}>Category: {inv.category}</Text>
                  <Text style={[styles.investMetaText, { color: colors.mutedForeground }]}>Start: {inv.startDate}</Text>
                </View>
                {inv.targetCompletionDate && (
                  <Text style={[styles.investMetaText, { color: colors.mutedForeground }]}>Target completion: {inv.targetCompletionDate}</Text>
                )}
                <View style={styles.investGrid}>
                  <InvestRow label="Budgeted Capital" value={`$${inv.budgetedCapital}`} colors={colors} />
                  <InvestRow label="Estimated Profit" value={`$${inv.estimatedProfit}`} colors={colors} />
                  {inv.status === "complete" ? (
                    <>
                      <InvestRow label="Actual Revenue" value={`$${inv.actualRevenue ?? 0}`} colors={colors} />
                      <InvestRow label="Actual Expenses" value={`$${inv.actualExpenses ?? 0}`} colors={colors} />
                      <InvestRow
                        label="Actual Profit"
                        value={`$${inv.actualProfit ?? 0}`}
                        colors={colors}
                        highlight
                        positive={(inv.actualProfit ?? 0) >= inv.estimatedProfit}
                      />
                    </>
                  ) : (
                    <Text style={[styles.pendingCompletion, { color: colors.mutedForeground }]}>Awaiting completion data (actual revenue and expenses).</Text>
                  )}
                </View>
                {inv.notes && <Text style={[styles.investNotes, { color: colors.mutedForeground }]}>{inv.notes}</Text>}
                <Text style={[styles.investEntered, { color: colors.mutedForeground }]}>Entered by {inv.enteredBy} on {inv.enteredDate}</Text>
                {inv.completedDate && <Text style={[styles.investEntered, { color: colors.mutedForeground }]}>Completed on {inv.completedDate}</Text>}
                {inv.status === "active" && (
                  <PrimaryButton title="Mark Complete" size="sm" onPress={() => openCompleteModal(inv.id)} style={{ marginTop: 6 }} />
                )}
              </View>
            ))}
          </View>
        )}

        {/* Settings tab */}
        {activeTab === "settings" && (
          <View style={[styles.settingsCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
            <Text style={[styles.settingsTitle, { color: colors.foreground }]}>Group Settings</Text>
            <Text style={[styles.settingsNote, { color: colors.mutedForeground }]}>Only admins can edit these values. Members can view them in their portal.</Text>

            <InvestInput
              label="Group Name"
              value={settingsForm.groupName}
              onChangeText={(v: string) => setSettingsForm((f) => ({ ...f, groupName: v }))}
              placeholder="e.g. Mukando Savings Group"
              colors={colors}
            />
            <InvestInput
              label="Contribution Amount ($)"
              value={settingsForm.contributionAmount}
              onChangeText={(v: string) => setSettingsForm((f) => ({ ...f, contributionAmount: v }))}
              placeholder="0.00"
              keyboardType="decimal-pad"
              colors={colors}
            />
            <Text style={[styles.settingsFieldLabel, { color: colors.foreground }]}>Contribution Cycle</Text>
            <View style={styles.cycleRow}>
              {([
                { label: "Weekly", value: "weekly" },
                { label: "Bi-weekly", value: "bi-weekly" },
                { label: "Monthly", value: "monthly" },
              ] as const).map((opt) => (
                <TouchableOpacity
                  key={opt.value}
                  activeOpacity={0.8}
                  onPress={() => setSettingsForm((f) => ({ ...f, contributionCycle: opt.value }))}
                  style={[
                    styles.cycleChip,
                    {
                      backgroundColor: settingsForm.contributionCycle === opt.value ? colors.primary : colors.secondary,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.cycleChipText,
                      { color: settingsForm.contributionCycle === opt.value ? "#ffffff" : colors.primary },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <InvestInput
              label="Interest Rate (%)"
              value={settingsForm.interestRate}
              onChangeText={(v: string) => setSettingsForm((f) => ({ ...f, interestRate: v }))}
              placeholder="e.g. 10"
              keyboardType="decimal-pad"
              colors={colors}
            />
            <PrimaryButton title="Save Group Settings" onPress={handleSaveGroupSettings} loading={saving} style={{ marginTop: 8 }} />
          </View>
        )}

        {/* Proceeds tab */}
        {activeTab === "proceeds" && (
          <View style={styles.list}>
            <View style={[styles.proceedsActionCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.proceedsCardTitle, { color: colors.foreground }]}>Proceeds Distribution</Text>
              <Text style={[styles.proceedsCardDesc, { color: colors.mutedForeground }]}>Contribution pool + investment pool, then divided by active members, gives each member's share.</Text>
              <PrimaryButton
                title="Calculate Proceeds"
                onPress={handleCalculateProceeds}
                loading={loadingProceeds}
                style={{ marginTop: 12 }}
              />
            </View>

            {proceedsError && (
              <View style={[styles.errorBox, { backgroundColor: "#fee2e2", borderColor: "#fca5a5" }]}>
                <Text style={[styles.errorBoxText, { color: "#991b1b" }]}>{proceedsError}</Text>
              </View>
            )}

            {proceedsCalculation && (
              <>
                <View style={[styles.proceedsResultCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                  <View style={styles.proceedsResultHeader}>
                    <Text style={[styles.proceedsResultTitle, { color: colors.foreground }]}>Calculation Preview</Text>
                    <Feather name="check-circle" size={18} color="#16a34a" />
                  </View>
                  <Text style={[styles.proceedsFormulaText, { color: colors.mutedForeground }]}>Formula: (Money at hand + Investment pool) / Active members = Individual share</Text>
                  <View style={styles.proceedsResultStat}>
                    <Text style={[styles.proceedsResultLabel, { color: colors.mutedForeground }]}>Money at Hand</Text>
                    <Text style={[styles.proceedsResultValue, { color: colors.foreground }]}>{formatMoney(proceedsCalculation.moneyAtHand)}</Text>
                  </View>
                  <View style={styles.proceedsResultStat}>
                    <Text style={[styles.proceedsResultLabel, { color: colors.mutedForeground }]}>Investment Pool</Text>
                    <Text style={[styles.proceedsResultValue, { color: colors.foreground }]}>{formatMoney(proceedsCalculation.investmentPoolAvailable)}</Text>
                  </View>
                  <View style={styles.proceedsResultStat}>
                    <Text style={[styles.proceedsResultLabel, { color: colors.mutedForeground }]}>Total Proceeds</Text>
                    <Text style={[styles.proceedsResultValue, { color: colors.foreground }]}>{formatMoney(proceedsCalculation.totalProceeds)}</Text>
                  </View>
                  <View style={styles.proceedsResultStat}>
                    <Text style={[styles.proceedsResultLabel, { color: colors.mutedForeground }]}>Active Members</Text>
                    <Text style={[styles.proceedsResultValue, { color: colors.foreground }]}>{proceedsCalculation.activeMembers}</Text>
                  </View>
                  <View style={[styles.proceedsResultStat, { borderTopWidth: 1, borderTopColor: colors.border, paddingTopX: 10, marginTopX: 10 }]}>
                    <Text style={[styles.proceedsResultLabel, { color: colors.mutedForeground }]}>Per Member Share</Text>
                    <Text style={[styles.proceedsResultValue, { color: "#16a34a", fontFamily: "Inter_700Bold" }]}>{formatMoney(proceedsCalculation.sharePerMember)}</Text>
                  </View>
                </View>

                {proceedsCalculation.memberShares && proceedsCalculation.memberShares.length > 0 && (
                  <View style={[styles.proceedsTableCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <Text style={[styles.proceedsTableTitle, { color: colors.foreground }]}>Member Breakdown</Text>
                    <View style={styles.proceedsTableHeader}>
                      <Text style={[styles.proceedsTableHeaderCell, { color: colors.foreground, flex: 1.5 }]}>Member</Text>
                      <Text style={[styles.proceedsTableHeaderCell, { color: colors.foreground }]}>Share</Text>
                      <Text style={[styles.proceedsTableHeaderCell, { color: colors.foreground }]}>Loan Paid</Text>
                      <Text style={[styles.proceedsTableHeaderCell, { color: colors.foreground }]}>Net</Text>
                    </View>
                    {proceedsCalculation.memberShares.map((share: any) => (
                      <View key={share.memberId} style={[styles.proceedsTableRow, { borderBottomColor: colors.border }]}> 
                        <Text style={[styles.proceedsTableCell, { color: colors.foreground, flex: 1.5 }]} numberOfLines={1}>
                          {share.memberName}
                        </Text>
                        <Text style={[styles.proceedsTableCell, { color: colors.foreground }]}>
                          {formatMoney(share.shareAmount)}
                        </Text>
                        <Text style={[styles.proceedsTableCell, { color: (share.loanRepaidFromShare ?? 0) > 0 ? "#dc2626" : colors.foreground }]}> 
                          {formatMoney(share.loanRepaidFromShare)}
                        </Text>
                        <Text style={[styles.proceedsTableCell, { color: (share.netReceived ?? 0) > 0 ? "#16a34a" : colors.foreground, fontFamily: "Inter_600SemiBold" }]}> 
                          {formatMoney(share.netReceived)}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}

                <PrimaryButton
                  title="Distribute Shares"
                  onPress={handleDistributeShares}
                  loading={loadingProceeds}
                  style={{ marginTop: 8 }}
                />

                <PrimaryButton
                  title="Download Cycle Summary PDF"
                  onPress={handleDownloadCycleSummary}
                  loading={downloadingSummary}
                  variant="secondary"
                  style={{ marginTop: 8 }}
                />
              </>
            )}

            {shareDistributions.length > 0 && (
              <View style={styles.list}>
                <Text style={[styles.proceedsHistoryTitle, { color: colors.foreground }]}>Distributed Shares</Text>
                <View style={[styles.proceedsTableCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
                  <View style={styles.proceedsTableHeader}>
                    <Text style={[styles.proceedsTableHeaderCell, { color: colors.foreground, flex: 1.4 }]}>Member</Text>
                    <Text style={[styles.proceedsTableHeaderCell, { color: colors.foreground }]}>Individual Share</Text>
                    <Text style={[styles.proceedsTableHeaderCell, { color: colors.foreground }]}>Loan Repaid</Text>
                    <Text style={[styles.proceedsTableHeaderCell, { color: colors.foreground }]}>Net</Text>
                  </View>
                  {shareDistributions.map((dist) => (
                    <View key={dist.id} style={[styles.proceedsTableRow, { borderBottomColor: colors.border }]}> 
                      <Text style={[styles.proceedsTableCell, { color: colors.foreground, flex: 1.4 }]} numberOfLines={1}>
                        {dist.memberName}
                      </Text>
                      <Text style={[styles.proceedsTableCell, { color: colors.foreground }]}>{formatMoney(dist.shareAmount)}</Text>
                      <Text style={[styles.proceedsTableCell, { color: "#dc2626" }]}>{formatMoney(dist.loanRepaidFromShare)}</Text>
                      <Text style={[styles.proceedsTableCell, { color: "#16a34a", fontFamily: "Inter_600SemiBold" }]}>{formatMoney(dist.netReceived)}</Text>
                    </View>
                  ))}
                </View>

                <Text style={[styles.proceedsHistoryTitle, { color: colors.foreground }]}>Members and Shares</Text>
                <View style={{ gap: 10 }}>
                  {shareDistributions.map((dist) => (
                    <View key={`list-${dist.id}`} style={[styles.shareDistCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                      <View style={styles.shareDistHeader}>
                        <Text style={[styles.shareDistName, { color: colors.foreground }]}>{dist.memberName}</Text>
                        <Badge label={formatMoney(dist.shareAmount)} variant={(dist.shareAmount ?? 0) > 0 ? "success" : "neutral"} />
                      </View>
                      <View style={styles.shareDistRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.shareDistLabel, { color: colors.mutedForeground }]}>Individual Share</Text>
                          <Text style={[styles.shareDistValue, { color: colors.foreground }]}>{formatMoney(dist.shareAmount)}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.shareDistLabel, { color: colors.mutedForeground }]}>Loan Repaid</Text>
                          <Text style={[styles.shareDistValue, { color: "#dc2626" }]}>{formatMoney(dist.loanRepaidFromShare)}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.shareDistLabel, { color: colors.mutedForeground }]}>Net Received</Text>
                          <Text style={[styles.shareDistValue, { color: "#16a34a", fontFamily: "Inter_700Bold" }]}>{formatMoney(dist.netReceived)}</Text>
                        </View>
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            )}
          </View>
        )}
      </ScrollView>

      {/* New investment modal */}
      <Modal visible={showInvestmentModal} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowInvestmentModal(false)}>
        <View style={[styles.modal, { backgroundColor: colors.background }]}>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, { color: colors.foreground }]}>Add Investment Project</Text>
            <TouchableOpacity onPress={() => setShowInvestmentModal(false)} activeOpacity={0.7}>
              <Feather name="x" size={22} color={colors.foreground} />
            </TouchableOpacity>
          </View>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingBottom: 40 }}>
            <InvestInput label="Project Name" value={investForm.projectName} onChangeText={(v: string) => setInvestForm((f) => ({ ...f, projectName: v }))} placeholder="e.g. Poultry Feed Venture" colors={colors} />
            <InvestInput label="Budgeted Capital ($)" value={investForm.budgetedCapital} onChangeText={(v: string) => setInvestForm((f) => ({ ...f, budgetedCapital: v }))} placeholder="0.00" keyboardType="decimal-pad" colors={colors} />
            <InvestInput label="Estimated Profit ($)" value={investForm.estimatedProfit} onChangeText={(v: string) => setInvestForm((f) => ({ ...f, estimatedProfit: v }))} placeholder="0.00" keyboardType="decimal-pad" colors={colors} />
            <View style={styles.modalRow}>
              <InvestInput label="Category" value={investForm.category} onChangeText={(v: string) => setInvestForm((f) => ({ ...f, category: v }))} placeholder="e.g. Agriculture" colors={colors} />
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={[styles.investInputLabel, { color: colors.foreground }]}>Target Completion</Text>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={openTargetDatePicker}
                  style={[styles.datePickerButton, { backgroundColor: colors.card, borderColor: colors.border }]}
                >
                  <Text style={[styles.datePickerButtonText, { color: investForm.targetCompletionDate ? colors.foreground : colors.mutedForeground }]}>
                    {investForm.targetCompletionDate || "Select date"}
                  </Text>
                  <Feather name="calendar" size={16} color={colors.mutedForeground} />
                </TouchableOpacity>
              </View>
            </View>
            <InvestInput label="Notes (optional)" value={investForm.notes} onChangeText={(v: string) => setInvestForm((f) => ({ ...f, notes: v }))} placeholder="Scope, assumptions, risk notes..." colors={colors} multiline />
            <PrimaryButton title="Create Project" onPress={handleSaveInvestment} loading={saving} style={{ marginTop: 8 }} />
          </ScrollView>
          {showTargetDatePicker && (
            <DateTimePicker
              value={targetDateValue}
              mode="date"
              display={Platform.OS === "ios" ? "inline" : "default"}
              minimumDate={new Date()}
              onChange={handleTargetDateChange}
            />
          )}
        </View>
      </Modal>

      {/* Completion modal */}
      <Modal visible={showCompleteModal} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowCompleteModal(false)}>
        <View style={[styles.modal, { backgroundColor: colors.background }]}> 
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, { color: colors.foreground }]}>Complete Investment Project</Text>
            <TouchableOpacity onPress={() => setShowCompleteModal(false)} activeOpacity={0.7}>
              <Feather name="x" size={22} color={colors.foreground} />
            </TouchableOpacity>
          </View>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingBottom: 40 }}>
            <InvestInput label="Actual Revenue ($)" value={completeForm.actualRevenue} onChangeText={(v: string) => setCompleteForm((f) => ({ ...f, actualRevenue: v }))} placeholder="0.00" keyboardType="decimal-pad" colors={colors} />
            <InvestInput label="Actual Expenses ($)" value={completeForm.actualExpenses} onChangeText={(v: string) => setCompleteForm((f) => ({ ...f, actualExpenses: v }))} placeholder="0.00" keyboardType="decimal-pad" colors={colors} />
            <InvestInput label="Completion Notes (optional)" value={completeForm.completionNotes} onChangeText={(v: string) => setCompleteForm((f) => ({ ...f, completionNotes: v }))} placeholder="Outcome summary, lessons learned..." colors={colors} multiline />
            <PrimaryButton title="Set Status to Complete" onPress={handleCompleteInvestment} loading={saving} style={{ marginTop: 8 }} />
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

function InvestRow({ label, value, colors, highlight, positive }: any) {
  return (
    <View style={styles.investRow}>
      <Text style={[styles.investLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <Text style={[styles.investValue, { color: highlight ? (positive ? "#166534" : "#991b1b") : colors.foreground, fontFamily: "Inter_600SemiBold" }]}>{value}</Text>
    </View>
  );
}

function InvestInput({ label, value, onChangeText, placeholder, keyboardType, multiline, colors }: any) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={[styles.investInputLabel, { color: colors.foreground }]}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        keyboardType={keyboardType}
        multiline={multiline}
        numberOfLines={multiline ? 3 : 1}
        placeholderTextColor={colors.mutedForeground}
        style={[styles.investInputField, { color: colors.foreground, backgroundColor: colors.card, borderColor: colors.border, height: multiline ? 80 : 48 }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  noAccess: { fontSize: 16, fontFamily: "Inter_500Medium" },
  content: { paddingHorizontal: 20, gap: 16 },
  pageTitle: { fontSize: 26, fontFamily: "Inter_700Bold", letterSpacing: -0.5 },
  statsGrid: { flexDirection: "row", gap: 12 },
  investSummaryCard: { borderRadius: 14, borderWidth: 1, padding: 12, gap: 8 },
  investSummaryHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  investSummaryTitle: { fontSize: 14, fontFamily: "Inter_700Bold" },
  investSummaryStatsRow: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  investSummaryStat: { fontSize: 12, fontFamily: "Inter_500Medium" },
  investSummaryProfit: { fontSize: 12, fontFamily: "Inter_500Medium" },
  investSummaryValue: { fontFamily: "Inter_700Bold" },
  tabs: { flexDirection: "row", borderRadius: 12, padding: 4, gap: 2 },
  tab: { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: "center" },
  tabText: { fontSize: 13, fontFamily: "Inter_600SemiBold" },
  list: { gap: 12 },
  settingsCard: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 12 },
  settingsTitle: { fontSize: 16, fontFamily: "Inter_700Bold" },
  settingsNote: { fontSize: 12, fontFamily: "Inter_400Regular" },
  settingsFieldLabel: { fontSize: 14, fontFamily: "Inter_500Medium" },
  cycleRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  cycleChip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  cycleChipText: { fontSize: 12, fontFamily: "Inter_600SemiBold" },
  memberCard: { borderRadius: 16, padding: 16, flexDirection: "row", gap: 12, alignItems: "flex-start", borderWidth: 1 },
  memberAvatar: { width: 48, height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  memberInitials: { fontSize: 16, fontFamily: "Inter_700Bold" },
  memberName: { fontSize: 15, fontFamily: "Inter_600SemiBold" },
  memberEmail: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 1 },
  memberBadges: { flexDirection: "row", gap: 6, marginTop: 6 },
  memberBalance: { fontSize: 13, fontFamily: "Inter_600SemiBold", marginTop: 4 },
  memberActions: { gap: 8 },
  actionBtn: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  loanCard: { borderRadius: 16, padding: 16, gap: 12, borderWidth: 1 },
  loanHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  loanMember: { fontSize: 15, fontFamily: "Inter_600SemiBold" },
  loanPurpose: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 2 },
  loanDetails: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  loanStat: { gap: 2, minWidth: "20%" },
  loanStatLabel: { fontSize: 11, fontFamily: "Inter_400Regular" },
  loanStatValue: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
  loanActionsRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  investCard: { borderRadius: 16, padding: 16, gap: 10, borderWidth: 1 },
  investHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  investMonth: { fontSize: 16, fontFamily: "Inter_700Bold" },
  investMetaRow: { flexDirection: "row", justifyContent: "space-between", gap: 10 },
  investMetaText: { fontSize: 12, fontFamily: "Inter_400Regular" },
  investGrid: { gap: 8 },
  investRow: { flexDirection: "row", justifyContent: "space-between" },
  pendingCompletion: { fontSize: 12, fontFamily: "Inter_400Regular" },
  investLabel: { fontSize: 13, fontFamily: "Inter_400Regular" },
  investValue: { fontSize: 13 },
  investNotes: { fontSize: 13, fontFamily: "Inter_400Regular", fontStyle: "italic" },
  investEntered: { fontSize: 11, fontFamily: "Inter_400Regular" },
  modal: { flex: 1, padding: 24, paddingTop: 20 },
  modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 20 },
  modalTitle: { fontSize: 20, fontFamily: "Inter_700Bold" },
  modalRow: { flexDirection: "row", gap: 12 },
  investInputLabel: { fontSize: 14, fontFamily: "Inter_500Medium" },
  datePickerButton: { height: 48, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, alignItems: "center", justifyContent: "space-between", flexDirection: "row" },
  datePickerButtonText: { fontSize: 15, fontFamily: "Inter_400Regular" },
  investInputField: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15, fontFamily: "Inter_400Regular" },
  proceedsActionCard: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 8 },
  proceedsCardTitle: { fontSize: 16, fontFamily: "Inter_700Bold" },
  proceedsCardDesc: { fontSize: 13, fontFamily: "Inter_400Regular", lineHeight: 18 },
  errorBox: { borderRadius: 12, borderWidth: 1, padding: 12 },
  errorBoxText: { fontSize: 13, fontFamily: "Inter_500Medium", lineHeight: 18 },
  proceedsResultCard: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 12 },
  proceedsResultHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  proceedsResultTitle: { fontSize: 15, fontFamily: "Inter_600SemiBold" },
  proceedsFormulaText: { fontSize: 12, fontFamily: "Inter_400Regular", lineHeight: 17 },
  proceedsResultStat: { gap: 4 },
  proceedsResultLabel: { fontSize: 12, fontFamily: "Inter_400Regular" },
  proceedsResultValue: { fontSize: 18, fontFamily: "Inter_700Bold" },
  proceedsTableCard: { borderRadius: 16, borderWidth: 1, padding: 12, gap: 8 },
  proceedsTableTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", marginBottom: 4 },
  proceedsTableHeader: { flexDirection: "row", gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#e5e7eb" },
  proceedsTableHeaderCell: { fontSize: 11, fontFamily: "Inter_600SemiBold", textAlign: "center", flex: 1 },
  proceedsTableRow: { flexDirection: "row", gap: 8, paddingVertical: 10, borderBottomWidth: 1, alignItems: "center" },
  proceedsTableCell: { fontSize: 12, fontFamily: "Inter_500Medium", textAlign: "center", flex: 1 },
  proceedsHistoryTitle: { fontSize: 16, fontFamily: "Inter_700Bold", marginTop: 8 },
  shareDistCard: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  shareDistHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  shareDistName: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
  shareDistDate: { fontSize: 11, fontFamily: "Inter_400Regular" },
  shareDistRow: { flexDirection: "row", gap: 12 },
  shareDistLabel: { fontSize: 11, fontFamily: "Inter_400Regular" },
  shareDistValue: { fontSize: 13, fontFamily: "Inter_600SemiBold", marginTop: 2 },
  shareDistNotes: { fontSize: 12, fontFamily: "Inter_400Regular", lineHeight: 16, marginTop: 4 },
});
