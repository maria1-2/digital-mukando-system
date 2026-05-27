
import React, { useEffect, useState } from "react";
import { Alert, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, useWindowDimensions } from "react-native";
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
import { SimpleBarChart, BarDataPoint } from "@/components/SimpleBarChart";

type Tab = "insights" | "members" | "loans" | "investments" | "settings" | "proceeds";

interface MonthlySummaryRow {
  month: string;
  paidCount: number;
  pendingCount: number;
  totalMembers: number;
  totalAmount: number;
  complianceRate: number;
}

interface AdminInsightMember {
  memberId: string;
  memberName: string;
  score: number;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  scoreChange: number;
  overdueLoans: number;
  lateContributions: number;
  warning: string;
}

interface AdminInsightLoanAlert {
  loanId: string;
  memberId: string;
  memberName: string;
  amount?: number | string;
  status: string;
  dueDate?: string | null;
  daysUntilDue?: number | null;
  defaultProbability?: number;
  riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  alertLevel: "warning" | "critical";
  message: string;
  severity?: string;
}

interface AdminInsights {
  groupName: string;
  generatedAt: string;
  groupHealthScore: number;
  monthComparison: { overdueLoansChange: number; overdueLoansDirection: string };
  predictedDefaults: Array<{
    loanId: string;
    memberId: string;
    memberName: string;
    probability: number;
    confidence_lower?: number;
    confidence_upper?: number;
    riskLevel: string;
    reasons?: string[];
    reasonBreakdown?: Array<{ factor: string; value: number; impact: string; message: string }>;
    mlMethod?: string;
  }>;
  repaymentDelayForecasts: Array<{
    loanId: string;
    memberId: string;
    memberName: string;
    predictedDaysLate: number;
    delayCategory: string;
    confidenceLower: number;
    confidenceUpper: number;
    method: string;
    reasons: string[];
  }>;
  liquidityStatus: {
    cashOnHand: number;
    projectedInflow7Days: number;
    liquidityMonthsBuffer: number;
    liquidityStatus: "healthy" | "tight" | "critical";
  };
  actionItems: {
    membersToContact: Array<{ memberId: string; memberName: string; reason: string }>;
    loansToApprove: Array<{ loanId: string; memberId: string; memberName: string; amount: number }>;
    loansToCollect: Array<{ loanId: string; memberId: string; memberName: string; daysOverdue: number }>;
  };
  portfolio: {
    totalMembers: number;
    activeMembers: number;
    approvedLoans: number;
    pendingLoans: number;
    repaidLoans: number;
    rejectedLoans: number;
    overdueLoans: number;
    highRiskLoans: number;
    totalOutstandingPrincipal: number;
    totalOutstandingBalance: number;
    totalRepaid: number;
    averageCreditScore: number;
    repaymentRate: number;
    defaultRate: number;
    contributionOnTimeRate: number;
  };
  riskDistribution: {
    low: number;
    medium: number;
    high: number;
  };
  trendSummary: {
    lateContributions30Days: number;
    completedContributions30Days: number;
    lateContributionRate30Days: number;
    scoreImprovingMembers: number;
    scoreDecliningMembers: number;
    scoreStableMembers: number;
  };
  forecastSummary: {
    expectedRepayments7Days: number;
    expectedRepayments30Days: number;
  };
  cashflowForecast: {
    method: string;
    currentWeeklyNetCashflow: number;
    forecast7Days: number;
    forecast30Days: number;
    forecast90Days: number;
    trendDirection: string;
    weeklyForecasts: number[];
  };
  memberSegments: {
    segmentCounts: Record<string, number>;
    members: Array<{
      memberId: string;
      memberName: string;
      segment: string;
      reason?: string;
      latestScore?: number;
      averageScore?: number;
      scoreTrend?: number;
    }>;
    topMembers: Array<{
      memberId: string;
      memberName: string;
      segment: string;
      reason?: string;
      latestScore?: number;
      averageScore?: number;
      scoreTrend?: number;
    }>;
  };
  atRiskMembers: AdminInsightMember[];
  loanAlerts: AdminInsightLoanAlert[];
  recommendations: string[];
}

export default function AdminScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { user, authenticatedRequest, getApiBaseUrl, getAccessToken } = useAuth();
  const { members, loans, investments, groupSettings, approveLoan, rejectLoan, updateMemberStatus, updateMemberRole, editMemberProfile, addInvestmentRecord, completeInvestmentProject, updateGroupSettings, getFinancialPools, calculateProceeds, distributeShares, shareDistributions } = useGroup();
  const [activeTab, setActiveTab] = useState<Tab>("insights");
  const [monthlySummary, setMonthlySummary] = useState<MonthlySummaryRow[]>([]);
  const [loadingMonthly, setLoadingMonthly] = useState(false);
  const [showInvestmentModal, setShowInvestmentModal] = useState(false);
  const [showCompleteModal, setShowCompleteModal] = useState(false);
  const [selectedInvestmentId, setSelectedInvestmentId] = useState<string | null>(null);
  const [proceedsCalculation, setProceedsCalculation] = useState<any>(null);
  const [loadingProceeds, setLoadingProceeds] = useState(false);
  const [downloadingSummary, setDownloadingSummary] = useState(false);
  const [downloadingSettlement, setDownloadingSettlement] = useState(false);
  const [proceedsError, setProceedsError] = useState<string | null>(null);
  const [settlementSummary, setSettlementSummary] = useState<any>(null);
  const [loadingSettlement, setLoadingSettlement] = useState(false);
  const [adminInsights, setAdminInsights] = useState<AdminInsights | null>(null);
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [investForm, setInvestForm] = useState({ projectName: "", budgetedCapital: "", estimatedProfit: "", category: "General", targetCompletionDate: "", notes: "" });
  const [showTargetDatePicker, setShowTargetDatePicker] = useState(false);
  const [targetDateValue, setTargetDateValue] = useState(new Date());
  const [selectedSegment, setSelectedSegment] = useState<string | null>(null);
  const [settingsForm, setSettingsForm] = useState({
    groupName: groupSettings.groupName,
    contributionAmount: String(groupSettings.contributionAmount),
    contributionCycle: groupSettings.contributionCycle,
    contributionWindowMonths: String(groupSettings.contributionWindowMonths ?? 3),
    interestRate: String(groupSettings.interestRate),
    latePenaltyRate: String(groupSettings.latePenaltyRate ?? ""),
    startDate: groupSettings.startDate ?? "",
    endDate: groupSettings.endDate ?? "",
    sessionStatus: groupSettings.sessionStatus ?? "active",
    sessionNotes: groupSettings.sessionNotes ?? "",
  });
  const [completeForm, setCompleteForm] = useState({ actualRevenue: "", actualExpenses: "", completionNotes: "" });
  const [saving, setSaving] = useState(false);

  // ── Pagination ────────────────────────────────────────────────────────────
  const PAGE_SIZE = 10;
  const [membersPage, setMembersPage] = useState(1);
  const [loansPage, setLoansPage] = useState(1);

  // ── Edit member profile ───────────────────────────────────────────────────
  const [editingMember, setEditingMember] = useState<(typeof members)[0] | null>(null);
  const [editForm, setEditForm] = useState({ firstName: "", lastName: "", phone: "", nationalId: "", email: "" });
  const [editSaving, setEditSaving] = useState(false);

  function openEdit(m: (typeof members)[0]) {
    const parts = m.name.split(" ");
    setEditForm({
      firstName: parts[0] ?? "",
      lastName: parts.slice(1).join(" ") ?? "",
      phone: m.phone ?? "",
      nationalId: m.nationalId ?? "",
      email: m.email ?? "",
    });
    setEditingMember(m);
  }

  async function saveEdit() {
    if (!editingMember) return;
    setEditSaving(true);
    try {
      await editMemberProfile(editingMember.id, {
        firstName: editForm.firstName.trim(),
        lastName: editForm.lastName.trim(),
        phone: editForm.phone.trim(),
        nationalId: editForm.nationalId.trim(),
        email: editForm.email.trim(),
      });
      setEditingMember(null);
    } catch (e: any) {
      Alert.alert("Error", e?.message ?? "Failed to update profile.");
    } finally {
      setEditSaving(false);
    }
  }

  useEffect(() => {
    setSettingsForm({
      groupName: groupSettings.groupName,
      contributionAmount: String(groupSettings.contributionAmount),
      contributionCycle: groupSettings.contributionCycle,
      contributionWindowMonths: String(groupSettings.contributionWindowMonths ?? 3),
      interestRate: String(groupSettings.interestRate),
      latePenaltyRate: String(groupSettings.latePenaltyRate ?? ""),
      startDate: groupSettings.startDate ?? "",
      endDate: groupSettings.endDate ?? "",
      sessionStatus: groupSettings.sessionStatus ?? "active",
      sessionNotes: groupSettings.sessionNotes ?? "",
    });
  }, [groupSettings]);

  useEffect(() => {
    if (user?.role === "admin") {
      void loadAdminInsights();
      void loadMonthlySummary();
    }
  }, [user?.id, user?.role]);

  useEffect(() => {
    if (user?.role === "admin") {
      setActiveTab("insights");
    }
  }, [user?.role]);

  async function loadAdminInsights() {
    setLoadingInsights(true);
    setInsightsError(null);
    try {
      const response = await authenticatedRequest("/admin/insights/", { timeoutMs: 60000 });
      if (!response.ok) {
        const contentType = response.headers.get("content-type");
        let payload: Record<string, any> | string = "";
        if (contentType?.includes("application/json")) {
          payload = await response.json().catch(() => ({} as Record<string, any>));
        } else {
          payload = await response.text().catch(() => response.statusText || "Unknown error");
        }
        const detail = typeof payload === "object" ? payload?.detail : payload;
        const errMsg = detail || response.statusText || "Unable to load admin insights.";
        const responseUrl = response.url || "unknown-url";
        const fullErr = `HTTP ${response.status}: ${errMsg} (${responseUrl})`;
        console.error(`[Admin Insights API Error] ${fullErr}`, { status: response.status, payload, url: responseUrl });
        throw new Error(fullErr);
      }

      setAdminInsights(await response.json());
    } catch (error: any) {
      console.error("[Admin Insights Error]", error?.message || error, { 
        name: error?.name, 
        code: error?.code 
      });
      const message = error?.message || "Unable to load admin insights.";
      setInsightsError(message);
    } finally {
      setLoadingInsights(false);
    }
  }

  function formatMoney(value: number | null | undefined) {
    return `$${Number(value ?? 0).toFixed(2)}`;
  }

  async function loadMonthlySummary() {
    setLoadingMonthly(true);
    try {
      const response = await authenticatedRequest("/contributions/monthly-summary/");
      if (response.ok) {
        setMonthlySummary(await response.json());
      }
    } catch {
      // Non-fatal — insights screen still shows without monthly summary
    } finally {
      setLoadingMonthly(false);
    }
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

  async function handleDownloadSettlementReport() {
    setDownloadingSettlement(true);
    try {
      const apiBaseUrl = getApiBaseUrl();
      const token = await getAccessToken();
      const pdfUrl = `${apiBaseUrl}/session/settlement/pdf/`;

      if (Platform.OS === "web") {
        const response = await authenticatedRequest("/session/settlement/pdf/", { method: "GET" });
        if (!response.ok) {
          const message = await response.text();
          throw new Error(message || "Unable to download settlement report.");
        }

        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = `settlement_report_${formatFilenameDate(new Date().toISOString())}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(objectUrl);
        return;
      }

      if (!token) {
        throw new Error("You must be logged in to download the settlement report.");
      }

      const filename = `settlement_report_${formatFilenameDate(new Date().toISOString())}.pdf`;
      const fileUri = `${FileSystem.cacheDirectory}${filename}`;
      const result = await FileSystem.downloadAsync(pdfUrl, fileUri, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(result.uri, {
          mimeType: "application/pdf",
          dialogTitle: "Download settlement report",
          UTI: "com.adobe.pdf",
        });
      } else {
        Alert.alert("Saved", `Settlement report saved to ${result.uri}`);
      }
    } catch (error: any) {
      Alert.alert("Download Error", error?.message || "Unable to download settlement report PDF.");
    } finally {
      setDownloadingSettlement(false);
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
      void loadAdminInsights();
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
    const parsedContributionWindowMonths = parseInt(settingsForm.contributionWindowMonths || "3", 10);
    const parsedInterestRate = parseFloat(settingsForm.interestRate);
    if (!Number.isFinite(parsedContributionAmount) || parsedContributionAmount <= 0) {
      Alert.alert("Invalid settings", "Contribution amount must be greater than 0.");
      return;
    }

    if (!Number.isFinite(parsedContributionWindowMonths) || parsedContributionWindowMonths <= 0) {
      Alert.alert("Invalid settings", "Contribution window must be at least 1 month.");
      return;
    }

    if (!Number.isFinite(parsedInterestRate) || parsedInterestRate < 0 || parsedInterestRate > 100) {
      Alert.alert("Invalid settings", "Interest rate must be between 0 and 100.");
      return;
    }

    const parsedLatePenalty = parseFloat(settingsForm.latePenaltyRate || "0");
    if (!Number.isFinite(parsedLatePenalty) || parsedLatePenalty < 0 || parsedLatePenalty > 100) {
      Alert.alert("Invalid settings", "Late penalty rate must be between 0 and 100.");
      return;
    }

    setSaving(true);
    try {
      await updateGroupSettings({
        groupName: settingsForm.groupName.trim(),
        contributionAmount: parsedContributionAmount,
        contributionCycle: settingsForm.contributionCycle,
        contributionWindowMonths: parsedContributionWindowMonths,
        interestRate: parsedInterestRate,
        latePenaltyRate: parsedLatePenalty,
        startDate: settingsForm.startDate || undefined,
        endDate: settingsForm.endDate || undefined,
        sessionStatus: settingsForm.sessionStatus as any,
        sessionNotes: settingsForm.sessionNotes.trim(),
      });
      void loadAdminInsights();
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
      void loadAdminInsights();
    } catch (error: any) {
      Alert.alert("Unable to complete investment", error?.message || "An unexpected error occurred.");
    } finally {
      setSaving(false);
    }
  }

  async function handlePreviewSettlement() {
    setLoadingSettlement(true);
    try {
      const response = await authenticatedRequest("/session/settlement/");
      if (!response.ok) {
        const payload = await response.json().catch(() => ({} as Record<string, any>));
        throw new Error(payload?.detail || "Unable to load settlement summary.");
      }

      setSettlementSummary(await response.json());
    } catch (error: any) {
      Alert.alert("Settlement Preview", error?.message || "Unable to load settlement summary.");
    } finally {
      setLoadingSettlement(false);
    }
  }

  async function handleCloseSession() {
    Alert.alert("Close Session", "This will close the current session and generate settlement data. Continue?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Close",
        style: "destructive",
        onPress: async () => {
          setLoadingSettlement(true);
          try {
            const response = await authenticatedRequest("/session/settlement/", { method: "POST" });
            if (!response.ok) {
              const payload = await response.json().catch(() => ({} as Record<string, any>));
              throw new Error(payload?.detail || "Unable to close session.");
            }

            const payload = await response.json();
            setSettlementSummary(payload.summary);
            void loadAdminInsights();
            Alert.alert("Session Closed", payload.message || "The session has been closed.");
          } catch (error: any) {
            Alert.alert("Unable to close session", error?.message || "An unexpected error occurred.");
          } finally {
            setLoadingSettlement(false);
          }
        },
      },
    ]);
  }

  async function handleApproveLoan(loanId: string) {
    try {
      await approveLoan(loanId);
      void loadAdminInsights();
    } catch (error: any) {
      Alert.alert("Unable to approve loan", error?.message || "An unexpected error occurred.");
    }
  }

  async function handleRejectLoan(loanId: string) {
    try {
      await rejectLoan(loanId);
      void loadAdminInsights();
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
            void loadAdminInsights();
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
      <View style={[styles.adminLayout, { paddingTop: insets.top }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[styles.tabBarContainer, { backgroundColor: colors.card, borderBottomColor: colors.border }]} contentContainerStyle={styles.tabBarContent}>
          {(["insights", "members", "loans", "investments", "proceeds", "settings"] as Tab[]).map((t) => (
            <TouchableOpacity
              key={t}
              onPress={() => {
                setActiveTab(t);
                if (t === "members") setMembersPage(1);
                if (t === "loans") setLoansPage(1);
              }}
              style={[styles.tabBarBtn, activeTab === t && { borderBottomWidth: 3, borderBottomColor: colors.primary }]}
              activeOpacity={0.7}
            >
              <Text style={[styles.tabBarBtnText, { color: activeTab === t ? colors.primary : colors.mutedForeground, fontWeight: activeTab === t ? "700" : "500" }]}>
                {t === "insights" ? "Insights" : t.charAt(0).toUpperCase() + t.slice(1)}
                {t === "loans" && pendingLoans.length > 0 ? ` (${pendingLoans.length})` : ""}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.mainContent, { paddingHorizontal: 16, paddingTop: 20, paddingBottom: insets.bottom + 84 }]} showsVerticalScrollIndicator={true} scrollEventThrottle={16}>
        <View style={styles.pageHeaderRow}>
          <View style={styles.pageHeaderLeft}>
            <View>
              <Text style={[styles.pageTitle, { color: colors.foreground }]}>Admin Panel</Text>
              <Text style={[styles.pageSubtitle, { color: colors.mutedForeground }]}>Insights, settings, and approvals for admins only</Text>
            </View>
          </View>
        </View>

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

        

        {/* Insights tab */}
        {activeTab === "insights" && (
          <View style={styles.list}>
            {adminInsights && !insightsError ? (
              <>
                {/* #1 Group Health Score - Top summary card */}
                {adminInsights?.groupHealthScore !== undefined && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Group Health Score</Text>
                    <View style={{ alignItems: "center", paddingVertical: 12 }}>
                      <Text style={{ fontSize: 48, fontFamily: "Inter_700Bold", color: adminInsights.groupHealthScore >= 70 ? "#16a34a" : adminInsights.groupHealthScore >= 50 ? "#f59e0b" : colors.destructive }}>
                        {adminInsights.groupHealthScore}
                      </Text>
                      <Text style={[{ fontSize: 13, fontFamily: "Inter_400Regular", marginTop: 4, color: colors.mutedForeground }]}>
                        {adminInsights.groupHealthScore >= 70 ? "Healthy" : adminInsights.groupHealthScore >= 50 ? "Fair" : "At Risk"}
                      </Text>
                    </View>
                  </View>
                )}

                {/* #3 Month-to-month comparison */}
                {adminInsights?.monthComparison && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Compared to Last Month</Text>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                      <Feather name={adminInsights.monthComparison.overdueLoansChange > 0 ? "trending-down" : "trending-up"} size={20} color={adminInsights.monthComparison.overdueLoansChange > 0 ? colors.destructive : "#16a34a"} />
                      <View>
                        <Text style={[{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: colors.foreground }]}>Overdue Loans</Text>
                        <Text style={[{ fontSize: 12, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginTop: 2 }]}>
                          {adminInsights.monthComparison.overdueLoansDirection === "worsening" ? "↑ Getting worse" : adminInsights.monthComparison.overdueLoansDirection === "improving" ? "↓ Getting better" : "→ Stable"} ({Math.abs(adminInsights.monthComparison.overdueLoansChange)})
                        </Text>
                      </View>
                    </View>
                  </View>
                )}

                {/* #9 Liquidity Status */}
                {adminInsights?.liquidityStatus && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Liquidity Status</Text>
                    <View style={styles.insightsGrid2}>
                      <View style={styles.insightsStat}>
                        <Text style={[styles.insightsStatLabel, { color: colors.mutedForeground }]}>Cash on Hand</Text>
                        <Text style={[styles.insightsStatValue, { color: colors.foreground }]}>
                          ${(adminInsights.liquidityStatus.cashOnHand / 1000).toFixed(1)}k
                        </Text>
                      </View>
                      <View style={styles.insightsStat}>
                        <Text style={[styles.insightsStatLabel, { color: colors.mutedForeground }]}>Months Buffer</Text>
                        <Text style={[styles.insightsStatValue, { color: adminInsights.liquidityStatus.liquidityStatus === "healthy" ? "#16a34a" : adminInsights.liquidityStatus.liquidityStatus === "tight" ? "#f59e0b" : colors.destructive }]}>
                          {adminInsights.liquidityStatus.liquidityMonthsBuffer.toFixed(1)}m
                        </Text>
                      </View>
                    </View>
                    <Text style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginTop: 8 }]}>
                      Status: {adminInsights.liquidityStatus.liquidityStatus}
                    </Text>
                  </View>
                )}

                {/* #4 Quick Action Buttons */}
                {adminInsights?.actionItems && (adminInsights.actionItems.loansToApprove?.length > 0 || adminInsights.actionItems.loansToCollect?.length > 0 || adminInsights.actionItems.membersToContact?.length > 0) && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Quick Actions</Text>
                    {adminInsights.actionItems.loansToApprove && adminInsights.actionItems.loansToApprove.length > 0 && (
                      <View style={{ marginBottom: 10 }}>
                        <Text style={[{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: colors.primary, marginBottom: 6 }]}>Loans to Approve ({adminInsights.actionItems.loansToApprove.length})</Text>
                        {adminInsights.actionItems.loansToApprove.map((loan) => (
                          <Text key={loan.loanId} style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginBottom: 4 }]}>
                            • {loan.memberName}: ${loan.amount}
                          </Text>
                        ))}
                      </View>
                    )}
                    {adminInsights.actionItems.loansToCollect && adminInsights.actionItems.loansToCollect.length > 0 && (
                      <View style={{ marginBottom: 10 }}>
                        <Text style={[{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: colors.destructive, marginBottom: 6 }]}>Overdue Collection ({adminInsights.actionItems.loansToCollect.length})</Text>
                        {adminInsights.actionItems.loansToCollect.map((loan) => (
                          <Text key={loan.loanId} style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginBottom: 4 }]}>
                            • {loan.memberName}: {loan.daysOverdue} days overdue
                          </Text>
                        ))}
                      </View>
                    )}
                    {adminInsights.actionItems.membersToContact && adminInsights.actionItems.membersToContact.length > 0 && (
                      <View>
                        <Text style={[{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: "#f59e0b", marginBottom: 6 }]}>Members to Contact ({adminInsights.actionItems.membersToContact.length})</Text>
                        {adminInsights.actionItems.membersToContact.map((member) => (
                          <Text key={member.memberId} style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginBottom: 4 }]}>
                            • {member.memberName}
                          </Text>
                        ))}
                      </View>
                    )}
                  </View>
                )}

                {/* #7 Predicted Defaults */}
                {adminInsights?.predictedDefaults && adminInsights.predictedDefaults.length > 0 && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Predicted Defaults</Text>
                    <Text style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginBottom: 8 }]}>ML-powered default risk forecast:</Text>
                    {adminInsights.predictedDefaults.map((loan) => (
                      <View key={loan.loanId} style={{ paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                          <Text style={[{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: colors.foreground }]}>{loan.memberName}</Text>
                          <Text style={[{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: loan.probability >= 80 ? colors.destructive : loan.probability >= 60 ? "#f59e0b" : "#16a34a" }]}>
                            {loan.probability}%
                          </Text>
                        </View>
                      </View>
                    ))}
                  </View>
                )}

                {adminInsights?.repaymentDelayForecasts && adminInsights.repaymentDelayForecasts.length > 0 && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Repayment Delay Forecasts</Text>
                    <Text style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginBottom: 8 }]}>Predicted days late for active loans:</Text>
                    {adminInsights.repaymentDelayForecasts.slice(0, 5).map((loan) => (
                      <View key={loan.loanId} style={{ paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                          <Text style={[{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: colors.foreground }]}>{loan.memberName}</Text>
                          <Text style={[{ fontSize: 12, fontFamily: "Inter_600SemiBold", color: loan.predictedDaysLate > 30 ? colors.destructive : loan.predictedDaysLate > 7 ? "#f59e0b" : "#16a34a" }]}>
                            {loan.predictedDaysLate.toFixed(1)} days
                          </Text>
                        </View>
                        <Text style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginTop: 2 }]}>
                          {loan.delayCategory.replace(/_/g, " ")} • {loan.confidenceLower.toFixed(1)}-{loan.confidenceUpper.toFixed(1)} days
                        </Text>
                      </View>
                    ))}
                  </View>
                )}

                {adminInsights?.cashflowForecast && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Cashflow Forecast</Text>
                    <View style={styles.insightsGrid2}>
                      <View style={styles.insightsStat}>
                        <Text style={[styles.insightsStatLabel, { color: colors.mutedForeground }]}>7 Days</Text>
                        <Text style={[styles.insightsStatValue, { color: colors.foreground }]}>{formatMoney(adminInsights.cashflowForecast.forecast7Days)}</Text>
                      </View>
                      <View style={styles.insightsStat}>
                        <Text style={[styles.insightsStatLabel, { color: colors.mutedForeground }]}>30 Days</Text>
                        <Text style={[styles.insightsStatValue, { color: colors.foreground }]}>{formatMoney(adminInsights.cashflowForecast.forecast30Days)}</Text>
                      </View>
                    </View>
                    <View style={styles.insightsGrid2}>
                      <View style={styles.insightsStat}>
                        <Text style={[styles.insightsStatLabel, { color: colors.mutedForeground }]}>90 Days</Text>
                        <Text style={[styles.insightsStatValue, { color: colors.foreground }]}>{formatMoney(adminInsights.cashflowForecast.forecast90Days)}</Text>
                      </View>
                      <View style={styles.insightsStat}>
                        <Text style={[styles.insightsStatLabel, { color: colors.mutedForeground }]}>Trend</Text>
                        <Text style={[styles.insightsStatValue, { color: adminInsights.cashflowForecast.trendDirection === "improving" ? "#16a34a" : adminInsights.cashflowForecast.trendDirection === "declining" ? colors.destructive : colors.foreground }]}>{adminInsights.cashflowForecast.trendDirection}</Text>
                      </View>
                    </View>
                  </View>
                )}

                {adminInsights?.memberSegments && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Member Segments</Text>
                    <View style={styles.insightsRiskRow}>
                      {Object.entries(adminInsights.memberSegments.segmentCounts).map(([segment, count]) => (
                        <TouchableOpacity
                          key={segment}
                          activeOpacity={0.8}
                          onPress={() => setSelectedSegment(segment)}
                          style={[styles.insightsRiskBand, { backgroundColor: segment === "reliable" ? "#dcfce7" : segment === "growing" ? "#e0f2fe" : segment === "watchlist" ? "#fee2e2" : "#f3f4f6" }]}
                        >
                          <Text style={[styles.insightsRiskValue, { color: segment === "reliable" ? "#166534" : segment === "growing" ? "#075985" : segment === "watchlist" ? "#991b1b" : "#374151" }]}>{count}</Text>
                          <Text style={[styles.insightsRiskLabel, { color: segment === "reliable" ? "#166534" : segment === "growing" ? "#075985" : segment === "watchlist" ? "#991b1b" : "#374151" }]}>{segment}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    <Text style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginTop: 8 }]}>Tap any segment to view the members inside it.</Text>
                    {adminInsights.memberSegments.topMembers.slice(0, 4).map((member, index) => (
                      <View key={`${member.memberId || "segment"}-${member.segment}-${index}`} style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.border, marginTop: 8 }}>
                        <Text style={[{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: colors.foreground }]}>{member.memberName}</Text>
                        <Text style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginTop: 2 }]}>{member.segment} {member.reason ? `• ${member.reason}` : ""}</Text>
                      </View>
                    ))}
                  </View>
                )}

                {/* Portfolio and Risk sections */}
                <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                  <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Portfolio Overview</Text>
                  <View style={styles.insightsGrid2}>
                    <View style={styles.insightsStat}>
                      <Text style={[styles.insightsStatLabel, { color: colors.mutedForeground }]}>Members</Text>
                      <Text style={[styles.insightsStatValue, { color: colors.foreground }]}>{adminInsights.portfolio.totalMembers}</Text>
                    </View>
                    <View style={styles.insightsStat}>
                      <Text style={[styles.insightsStatLabel, { color: colors.mutedForeground }]}>Avg Score</Text>
                      <Text style={[styles.insightsStatValue, { color: colors.foreground }]}>{adminInsights.portfolio.averageCreditScore}</Text>
                    </View>
                  </View>
                  <View style={styles.insightsGrid2}>
                    <View style={styles.insightsStat}>
                      <Text style={[styles.insightsStatLabel, { color: colors.mutedForeground }]}>Repayment Rate</Text>
                      <Text style={[styles.insightsStatValue, { color: colors.foreground }]}>{adminInsights.portfolio.repaymentRate}%</Text>
                    </View>
                    <View style={styles.insightsStat}>
                      <Text style={[styles.insightsStatLabel, { color: colors.mutedForeground }]}>Active Loans</Text>
                      <Text style={[styles.insightsStatValue, { color: colors.foreground }]}>{adminInsights.portfolio.approvedLoans}</Text>
                    </View>
                  </View>
                </View>
                {adminInsights.riskDistribution && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Risk Distribution</Text>
                    <View style={styles.insightsRiskRow}>
                      <View style={[styles.insightsRiskBand, { backgroundColor: "#dcfce7" }]}>
                        <Text style={[styles.insightsRiskValue, { color: "#166534" }]}>{adminInsights.riskDistribution.low}</Text>
                        <Text style={[styles.insightsRiskLabel, { color: "#166534" }]}>Low</Text>
                      </View>
                      <View style={[styles.insightsRiskBand, { backgroundColor: "#fef3c7" }]}>
                        <Text style={[styles.insightsRiskValue, { color: "#a16207" }]}>{adminInsights.riskDistribution.medium}</Text>
                        <Text style={[styles.insightsRiskLabel, { color: "#a16207" }]}>Mid</Text>
                      </View>
                      <View style={[styles.insightsRiskBand, { backgroundColor: "#fee2e2" }]}>
                        <Text style={[styles.insightsRiskValue, { color: "#991b1b" }]}>{adminInsights.riskDistribution.high}</Text>
                        <Text style={[styles.insightsRiskLabel, { color: "#991b1b" }]}>High</Text>
                      </View>
                    </View>
                  </View>
                )}
                {adminInsights.recommendations.length > 0 && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Recommendations</Text>
                    {adminInsights.recommendations.slice(0, 4).map((rec, idx) => (
                      <Text key={idx} style={[styles.insightsRecommendationText, { color: colors.foreground }]}>• {rec}</Text>
                    ))}
                  </View>
                )}
                {adminInsights.atRiskMembers.length > 0 && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>At-Risk Members ({adminInsights.atRiskMembers.length})</Text>
                    {adminInsights.atRiskMembers.slice(0, 5).map((m) => (
                      <View key={m.memberId} style={{ paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                          <Text style={[styles.insightsMemberName, { color: colors.foreground }]}>{m.memberName}</Text>
                          <Badge label={m.riskLevel} variant={m.riskLevel === "HIGH" ? "error" : "warning"} />
                        </View>
                        <Text style={[styles.insightsMemberWarning, { color: colors.mutedForeground }]}>{m.warning}</Text>
                      </View>
                    ))}
                  </View>
                )}
                {adminInsights.loanAlerts.length > 0 && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Loan Alerts ({adminInsights.loanAlerts.length})</Text>
                    {adminInsights.loanAlerts.slice(0, 5).map((alert, idx) => (
                      <View key={`${alert.loanId}-${idx}-${alert.severity || alert.message}`} style={[styles.insightsAlertRow, { borderLeftColor: alert.alertLevel === "critical" ? colors.destructive : "#f59e0b", borderLeftWidth: 3, paddingLeft: 10 }]}>
                        <Text style={[styles.insightsAlertMember, { color: colors.foreground }]}>{alert.memberName}</Text>
                        <Text style={[styles.insightsAlertMessage, { color: colors.mutedForeground }]}>{alert.message}</Text>
                        <Text style={[styles.insightsAlertMessage, { color: colors.mutedForeground }]}>
                          {alert.amount != null ? formatMoney(Number(alert.amount)) : "Amount unavailable"}
                          {typeof alert.defaultProbability === "number" ? ` • ${alert.defaultProbability}% risk` : ""}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}

                {/* ── Contributions Per Month Bar Chart ── */}
                {monthlySummary.length > 0 && (() => {
                  const last6 = monthlySummary.slice(-6);
                  const chartData: BarDataPoint[] = last6.map((row) => ({
                    label: row.month.split(" ")[0].substring(0, 3),
                    value: Math.round(row.totalAmount),
                  }));
                  const cardPad = 28;
                  const chartW = windowWidth - 40 - cardPad;
                  return (
                    <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                      <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Contributions Per Month</Text>
                      <Text style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginBottom: 10 }]}>
                        Total amount collected (last {last6.length} months)
                      </Text>
                      <SimpleBarChart
                        data={chartData}
                        width={chartW}
                        height={170}
                        barColor={colors.primary}
                        valueColor={colors.primary}
                        labelColor={colors.mutedForeground}
                        axisColor={colors.border}
                      />
                    </View>
                  );
                })()}

                {/* ── Compliance Rate Bar Chart ── */}
                {monthlySummary.length > 0 && (() => {
                  const last6 = monthlySummary.slice(-6);
                  const chartData: BarDataPoint[] = last6.map((row) => ({
                    label: row.month.split(" ")[0].substring(0, 3),
                    value: row.complianceRate,
                    color: row.complianceRate >= 80 ? "#16a34a" : row.complianceRate >= 50 ? "#f59e0b" : "#ef4444",
                  }));
                  const cardPad = 28;
                  const chartW = windowWidth - 40 - cardPad;
                  return (
                    <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                      <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Payment Compliance Rate (%)</Text>
                      <Text style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginBottom: 10 }]}>
                        % of active members who paid on time
                      </Text>
                      <SimpleBarChart
                        data={chartData}
                        width={chartW}
                        height={150}
                        barColor={colors.primary}
                        valueColor={colors.mutedForeground}
                        labelColor={colors.mutedForeground}
                        axisColor={colors.border}
                      />
                    </View>
                  );
                })()}

                {/* ── Monthly Contribution Summary Table ── */}
                {(monthlySummary.length > 0 || loadingMonthly) && (
                  <View style={[styles.insightsCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                    <Text style={[styles.insightsCardTitle, { color: colors.foreground }]}>Monthly Contribution Summary</Text>
                    {loadingMonthly ? (
                      <Text style={[{ fontSize: 12, fontFamily: "Inter_400Regular", color: colors.mutedForeground }]}>Loading…</Text>
                    ) : (
                      monthlySummary.slice().reverse().map((row) => {
                        const compliance = row.complianceRate;
                        const barColor = compliance >= 80 ? "#16a34a" : compliance >= 50 ? "#f59e0b" : "#ef4444";
                        const textColor = compliance >= 80 ? "#16a34a" : compliance >= 50 ? "#f59e0b" : "#ef4444";
                        return (
                          <View
                            key={row.month}
                            style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}
                          >
                            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                              <Text style={[{ fontSize: 13, fontFamily: "Inter_600SemiBold", color: colors.foreground }]}>{row.month}</Text>
                              <Text style={[{ fontSize: 13, fontFamily: "Inter_700Bold", color: colors.primary }]}>
                                ${row.totalAmount.toFixed(2)}
                              </Text>
                            </View>
                            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                              <Text style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground }]}>
                                {row.paidCount} / {row.totalMembers} members paid
                              </Text>
                              <Text style={[{ fontSize: 11, fontFamily: "Inter_700Bold", color: textColor }]}>
                                {compliance}%
                              </Text>
                            </View>
                            {/* Compliance progress bar */}
                            <View style={{ height: 4, backgroundColor: colors.border, borderRadius: 2, marginTop: 6 }}>
                              <View
                                style={{
                                  height: 4,
                                  width: `${Math.min(compliance, 100)}%`,
                                  backgroundColor: barColor,
                                  borderRadius: 2,
                                }}
                              />
                            </View>
                          </View>
                        );
                      })
                    )}
                  </View>
                )}
              </>
            ) : insightsError ? (
              <View style={[styles.errorBox, { backgroundColor: "#fee2e2", borderColor: "#fca5a5" }]}> 
                <Text style={[styles.errorBoxText, { color: "#991b1b", marginBottom: 8 }]}>{insightsError}</Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <TouchableOpacity
                    onPress={() => void loadAdminInsights()}
                    style={[styles.retryBtn, { backgroundColor: colors.primary }]}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.retryBtnText, { color: "#fff" }]}>Retry</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => Alert.alert("Troubleshooting", `Check the backend at ${getApiBaseUrl()} and ensure Django is running.`, [{ text: "OK" }])}
                    style={[styles.retryBtn, { backgroundColor: "#fff", borderWidth: 1, borderColor: colors.border }]}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.retryBtnText, { color: colors.foreground }]}>Help</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <View style={styles.centered}>
                <Text style={[styles.loadingText, { color: colors.mutedForeground }]}>Loading insights...</Text>
              </View>
            )}
          </View>
        )}

        {/* Members tab */}
        {activeTab === "members" && (
          <View style={styles.list}>
            {members.slice((membersPage - 1) * PAGE_SIZE, membersPage * PAGE_SIZE).map((m) => (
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
                    onPress={() => openEdit(m)}
                    style={[styles.actionBtn, { backgroundColor: colors.secondary }]}
                    activeOpacity={0.7}
                  >
                    <Feather name="edit-2" size={14} color={colors.primary} />
                  </TouchableOpacity>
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
            {/* Members pagination */}
            {members.length > PAGE_SIZE && (
              <View style={styles.paginationRow}>
                <TouchableOpacity
                  onPress={() => setMembersPage((p) => Math.max(1, p - 1))}
                  disabled={membersPage === 1}
                  style={[styles.pageBtn, { backgroundColor: membersPage === 1 ? colors.muted : colors.secondary }]}
                  activeOpacity={0.7}
                >
                  <Feather name="chevron-left" size={16} color={membersPage === 1 ? colors.mutedForeground : colors.primary} />
                </TouchableOpacity>
                <Text style={[styles.pageInfo, { color: colors.foreground }]}>
                  Page {membersPage} of {Math.ceil(members.length / PAGE_SIZE)}
                </Text>
                <TouchableOpacity
                  onPress={() => setMembersPage((p) => Math.min(Math.ceil(members.length / PAGE_SIZE), p + 1))}
                  disabled={membersPage === Math.ceil(members.length / PAGE_SIZE)}
                  style={[styles.pageBtn, { backgroundColor: membersPage === Math.ceil(members.length / PAGE_SIZE) ? colors.muted : colors.secondary }]}
                  activeOpacity={0.7}
                >
                  <Feather name="chevron-right" size={16} color={membersPage === Math.ceil(members.length / PAGE_SIZE) ? colors.mutedForeground : colors.primary} />
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {/* Loans tab */}
        {activeTab === "loans" && (
          <View style={styles.list}>
            {loans.slice((loansPage - 1) * PAGE_SIZE, loansPage * PAGE_SIZE).map((loan) => (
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
            {/* Loans pagination */}
            {loans.length > PAGE_SIZE && (
              <View style={styles.paginationRow}>
                <TouchableOpacity
                  onPress={() => setLoansPage((p) => Math.max(1, p - 1))}
                  disabled={loansPage === 1}
                  style={[styles.pageBtn, { backgroundColor: loansPage === 1 ? colors.muted : colors.secondary }]}
                  activeOpacity={0.7}
                >
                  <Feather name="chevron-left" size={16} color={loansPage === 1 ? colors.mutedForeground : colors.primary} />
                </TouchableOpacity>
                <Text style={[styles.pageInfo, { color: colors.foreground }]}>
                  Page {loansPage} of {Math.ceil(loans.length / PAGE_SIZE)}
                </Text>
                <TouchableOpacity
                  onPress={() => setLoansPage((p) => Math.min(Math.ceil(loans.length / PAGE_SIZE), p + 1))}
                  disabled={loansPage === Math.ceil(loans.length / PAGE_SIZE)}
                  style={[styles.pageBtn, { backgroundColor: loansPage === Math.ceil(loans.length / PAGE_SIZE) ? colors.muted : colors.secondary }]}
                  activeOpacity={0.7}
                >
                  <Feather name="chevron-right" size={16} color={loansPage === Math.ceil(loans.length / PAGE_SIZE) ? colors.mutedForeground : colors.primary} />
                </TouchableOpacity>
              </View>
            )}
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

            {/* Settings are available via the settings icon in the tab bar */}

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
            <InvestInput
              label="Contribution Window (Months)"
              value={settingsForm.contributionWindowMonths}
              onChangeText={(v: string) => setSettingsForm((f) => ({ ...f, contributionWindowMonths: v }))}
              placeholder="e.g. 3"
              keyboardType="number-pad"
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
            <InvestInput
              label="Late Penalty Rate (%)"
              value={settingsForm.latePenaltyRate}
              onChangeText={(v: string) => setSettingsForm((f) => ({ ...f, latePenaltyRate: v }))}
              placeholder="e.g. 2"
              keyboardType="decimal-pad"
              colors={colors}
            />
            <Text style={[styles.settingsFieldLabel, { color: colors.foreground }]}>Session Status</Text>
            <View style={styles.cycleRow}>
              {([
                { label: "Scheduled", value: "scheduled" },
                { label: "Active", value: "active" },
                { label: "Closed", value: "closed" },
                { label: "Suspended", value: "suspended" },
              ] as const).map((opt) => (
                <TouchableOpacity
                  key={opt.value}
                  activeOpacity={0.8}
                  onPress={() => setSettingsForm((f) => ({ ...f, sessionStatus: opt.value }))}
                  style={[
                    styles.cycleChip,
                    { backgroundColor: settingsForm.sessionStatus === opt.value ? colors.primary : colors.secondary },
                  ]}
                >
                  <Text style={[styles.cycleChipText, { color: settingsForm.sessionStatus === opt.value ? "#ffffff" : colors.primary }]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <InvestInput
              label="Session Start Date"
              value={settingsForm.startDate}
              onChangeText={(v: string) => setSettingsForm((f) => ({ ...f, startDate: v }))}
              placeholder="YYYY-MM-DD"
              colors={colors}
            />
            <InvestInput
              label="Session End Date"
              value={settingsForm.endDate}
              onChangeText={(v: string) => setSettingsForm((f) => ({ ...f, endDate: v }))}
              placeholder="YYYY-MM-DD"
              colors={colors}
            />
            <InvestInput
              label="Session Notes"
              value={settingsForm.sessionNotes}
              onChangeText={(v: string) => setSettingsForm((f) => ({ ...f, sessionNotes: v }))}
              placeholder="Cycle label, special rules, closure notes..."
              colors={colors}
              multiline
            />
            <View style={[styles.sessionActionCard, { backgroundColor: colors.background, borderColor: colors.border }]}> 
              <Text style={[styles.sessionActionTitle, { color: colors.foreground }]}>Session Settlement</Text>
              <Text style={[styles.sessionActionText, { color: colors.mutedForeground }]}>Preview arrears, outstanding principal, and final member share before closing the session.</Text>
              <View style={{ flexDirection: "row", gap: 10 }}>
                <PrimaryButton title="Preview Settlement" onPress={handlePreviewSettlement} loading={loadingSettlement} variant="secondary" style={{ flex: 1 }} />
                <PrimaryButton title="Close Session" onPress={handleCloseSession} loading={loadingSettlement} variant="danger" style={{ flex: 1 }} />
              </View>
              <PrimaryButton title="Download Settlement PDF" onPress={handleDownloadSettlementReport} loading={downloadingSettlement} variant="secondary" />
              {settlementSummary && (
                <View style={[styles.settlementSummaryCard, { backgroundColor: colors.card, borderColor: colors.border }]}> 
                  <Text style={[styles.sessionActionTitle, { color: colors.foreground }]}>Settlement Summary</Text>
                  <View style={styles.settlementRow}><Text style={[styles.sessionSummaryLabel, { color: colors.mutedForeground }]}>Contribution Total</Text><Text style={[styles.sessionSummaryValue, { color: colors.foreground }]}>{formatMoney(settlementSummary.contributionTotal)}</Text></View>
                  <View style={styles.settlementRow}><Text style={[styles.sessionSummaryLabel, { color: colors.mutedForeground }]}>Outstanding Arrears</Text><Text style={[styles.sessionSummaryValue, { color: colors.destructive }]}>{formatMoney(settlementSummary.outstandingArrears)}</Text></View>
                  <View style={styles.settlementRow}><Text style={[styles.sessionSummaryLabel, { color: colors.mutedForeground }]}>Total Proceeds</Text><Text style={[styles.sessionSummaryValue, { color: colors.foreground }]}>{formatMoney(settlementSummary.totalProceeds)}</Text></View>
                  <View style={styles.settlementRow}><Text style={[styles.sessionSummaryLabel, { color: colors.mutedForeground }]}>Share Per Member</Text><Text style={[styles.sessionSummaryValue, { color: colors.primary }]}>{formatMoney(settlementSummary.sharePerMember)}</Text></View>
                  <View style={styles.settlementRow}><Text style={[styles.sessionSummaryLabel, { color: colors.mutedForeground }]}>Ready to Settle</Text><Text style={[styles.sessionSummaryValue, { color: settlementSummary.settlementReady ? "#166534" : "#991b1b" }]}>{settlementSummary.settlementReady ? "Yes" : "No"}</Text></View>
                </View>
              )}
            </View>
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
                  <View style={[styles.proceedsResultStat, { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, marginTop: 10 }]}>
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
      </View>

      {/* Edit member profile modal */}
      <Modal visible={!!editingMember} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setEditingMember(null)}>
        <View style={[styles.modal, { backgroundColor: colors.background }]}>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, { color: colors.foreground }]}>Edit Member Profile</Text>
            <TouchableOpacity onPress={() => setEditingMember(null)} activeOpacity={0.7}>
              <Feather name="x" size={22} color={colors.foreground} />
            </TouchableOpacity>
          </View>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingBottom: 40 }}>
            <Text style={[styles.editMemberName, { color: colors.mutedForeground }]}>
              Editing: {editingMember?.name}
            </Text>
            <InvestInput label="First Name" value={editForm.firstName} onChangeText={(v: string) => setEditForm((f) => ({ ...f, firstName: v }))} placeholder="First name" colors={colors} />
            <InvestInput label="Last Name" value={editForm.lastName} onChangeText={(v: string) => setEditForm((f) => ({ ...f, lastName: v }))} placeholder="Last name" colors={colors} />
            <InvestInput label="Email" value={editForm.email} onChangeText={(v: string) => setEditForm((f) => ({ ...f, email: v }))} placeholder="email@example.com" keyboardType="email-address" colors={colors} />
            <InvestInput label="Phone Number" value={editForm.phone} onChangeText={(v: string) => setEditForm((f) => ({ ...f, phone: v }))} placeholder="+263 77 123 4567" keyboardType="phone-pad" colors={colors} />
            <InvestInput label="National ID" value={editForm.nationalId} onChangeText={(v: string) => setEditForm((f) => ({ ...f, nationalId: v }))} placeholder="63-123456A78" colors={colors} />
          </ScrollView>
          <PrimaryButton title={editSaving ? "Saving..." : "Save Changes"} onPress={saveEdit} loading={editSaving} style={{ marginTop: 16 }} />
        </View>
      </Modal>

      {/* New investment modal */}
      <Modal visible={showInvestmentModal} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowInvestmentModal(false)}>
        <View style={[styles.modal, { backgroundColor: colors.background }]}>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, { color: colors.foreground }]}>Add Investment Project</Text>
            <TouchableOpacity onPress={() => setShowInvestmentModal(false)} activeOpacity={0.7}>
              <Feather name="x" size={22} color={colors.foreground} />
            </TouchableOpacity>
          </View>
          <ScrollView showsVerticalScrollIndicator={true} scrollEventThrottle={16} contentContainerStyle={{ gap: 14, paddingBottom: 40 }}>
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
          <ScrollView showsVerticalScrollIndicator={true} scrollEventThrottle={16} contentContainerStyle={{ gap: 14, paddingBottom: 40 }}>
            <InvestInput label="Actual Revenue ($)" value={completeForm.actualRevenue} onChangeText={(v: string) => setCompleteForm((f) => ({ ...f, actualRevenue: v }))} placeholder="0.00" keyboardType="decimal-pad" colors={colors} />
            <InvestInput label="Actual Expenses ($)" value={completeForm.actualExpenses} onChangeText={(v: string) => setCompleteForm((f) => ({ ...f, actualExpenses: v }))} placeholder="0.00" keyboardType="decimal-pad" colors={colors} />
            <InvestInput label="Completion Notes (optional)" value={completeForm.completionNotes} onChangeText={(v: string) => setCompleteForm((f) => ({ ...f, completionNotes: v }))} placeholder="Outcome summary, lessons learned..." colors={colors} multiline />
            <PrimaryButton title="Set Status to Complete" onPress={handleCompleteInvestment} loading={saving} style={{ marginTop: 8 }} />
          </ScrollView>
        </View>
      </Modal>

      <Modal visible={selectedSegment !== null} animationType="fade" transparent onRequestClose={() => setSelectedSegment(null)}>
        <View style={styles.segmentModalBackdrop}>
          <View style={[styles.segmentModalCard, { backgroundColor: colors.background, borderColor: colors.border }]}> 
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>{selectedSegment ? `${selectedSegment.charAt(0).toUpperCase()}${selectedSegment.slice(1)} Members` : "Members"}</Text>
              <TouchableOpacity onPress={() => setSelectedSegment(null)} activeOpacity={0.7}>
                <Feather name="x" size={22} color={colors.foreground} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={true} scrollEventThrottle={16} contentContainerStyle={{ gap: 10, paddingBottom: 8 }}>
              {selectedSegment && adminInsights?.memberSegments?.members?.filter((member) => member.segment === selectedSegment).length ? (
                adminInsights.memberSegments.members
                  .filter((member) => member.segment === selectedSegment)
                  .map((member, index) => (
                    <View key={`${member.memberId || "segment-member"}-${member.segment}-${index}`} style={[styles.segmentMemberRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
                      <Text style={[{ fontSize: 14, fontFamily: "Inter_600SemiBold", color: colors.foreground }]}>{member.memberName || (member as any).member_name || "Unknown Member"}</Text>
                      <Text style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginTop: 2 }]}>Score {Math.round(Number(member.latestScore ?? 0))} • Trend {Math.round(Number(member.scoreTrend ?? 0))}</Text>
                      {member.reason ? <Text style={[{ fontSize: 11, fontFamily: "Inter_400Regular", color: colors.mutedForeground, marginTop: 2 }]}>{member.reason}</Text> : null}
                    </View>
                  ))
              ) : (
                <Text style={[{ fontSize: 13, fontFamily: "Inter_400Regular", color: colors.mutedForeground }]}>No members found for this segment.</Text>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function InvestRow(props: any) {
  const { label, value, colors, highlight, positive } = props;
  return (
    <View style={styles.investRow}>
      <Text style={[styles.investLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <Text style={[styles.investValue, { color: highlight ? (positive ? "#166534" : "#991b1b") : colors.foreground, fontFamily: "Inter_600SemiBold" }]}>{value}</Text>
    </View>
  );
}

function InvestInput(props: any) {
  const { label, value, onChangeText, placeholder, keyboardType, multiline, colors } = props;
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
  pageHeaderRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 12 },
  pageHeaderLeft: { flexDirection: "row", alignItems: "center", gap: 12 },
  adminLayout: { flex: 1, flexDirection: "column" },
  tabBarContainer: { borderBottomWidth: 1, maxHeight: 56 },
  tabBarContent: { paddingHorizontal: 16, paddingVertical: 0 },
  tabBarBtn: { paddingHorizontal: 16, paddingVertical: 14, marginHorizontal: 4, borderBottomWidth: 0 },
  tabBarBtnText: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
  mainContent: { gap: 12 },
  pageTitle: { fontSize: 26, fontFamily: "Inter_700Bold", letterSpacing: -0.5 },
  pageSubtitle: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 4, lineHeight: 16 },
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
  settingsHeaderBtn: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, borderWidth: 1 },
  settingsHeaderText: { fontSize: 13, fontFamily: "Inter_600SemiBold" },
  settingsCard: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 12 },
  settingsTitle: { fontSize: 16, fontFamily: "Inter_700Bold" },
  settingsNote: { fontSize: 12, fontFamily: "Inter_400Regular" },
  settingsFieldLabel: { fontSize: 14, fontFamily: "Inter_500Medium" },
  cycleRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  cycleChip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
  cycleChipText: { fontSize: 12, fontFamily: "Inter_600SemiBold" },
  sessionActionCard: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 10 },
  sessionActionTitle: { fontSize: 15, fontFamily: "Inter_700Bold" },
  sessionActionText: { fontSize: 12, fontFamily: "Inter_400Regular", lineHeight: 17 },
  settlementSummaryCard: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 8, marginTop: 2 },
  settlementRow: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  sessionSummaryLabel: { fontSize: 12, fontFamily: "Inter_400Regular" },
  sessionSummaryValue: { fontSize: 12, fontFamily: "Inter_700Bold" },
  memberCard: { borderRadius: 16, padding: 16, flexDirection: "row", gap: 12, alignItems: "flex-start", borderWidth: 1 },
  memberAvatar: { width: 48, height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  memberInitials: { fontSize: 16, fontFamily: "Inter_700Bold" },
  paginationRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 16, paddingVertical: 8 },
  pageBtn: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  pageInfo: { fontSize: 13, fontFamily: "Inter_600SemiBold" },
  memberName: { fontSize: 15, fontFamily: "Inter_600SemiBold" },
  memberEmail: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 1 },
  memberBadges: { flexDirection: "row", gap: 6, marginTop: 6 },
  memberBalance: { fontSize: 13, fontFamily: "Inter_600SemiBold", marginTop: 4 },
  memberActions: { gap: 8 },
  editMemberName: { fontSize: 13, fontFamily: "Inter_400Regular", marginBottom: 4 },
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
  retryBtn: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10 },
  retryBtnText: { fontSize: 13, fontFamily: "Inter_600SemiBold" },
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
  segmentModalBackdrop: { flex: 1, backgroundColor: "rgba(15, 23, 42, 0.45)", justifyContent: "center", padding: 18 },
  segmentModalCard: { borderRadius: 18, borderWidth: 1, padding: 16, maxHeight: "78%" },
  segmentMemberRow: { borderRadius: 14, borderWidth: 1, padding: 12 },
  insightsCard: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 8 },
  insightsCardTitle: { fontSize: 15, fontFamily: "Inter_700Bold", marginBottom: 4 },
  insightsGrid2: { flexDirection: "row", gap: 10 },
  insightsStat: { flex: 1, gap: 3 },
  insightsStatLabel: { fontSize: 11, fontFamily: "Inter_400Regular" },
  insightsStatValue: { fontSize: 18, fontFamily: "Inter_700Bold" },
  insightsRiskRow: { flexDirection: "row", gap: 8 },
  insightsRiskBand: { flex: 1, borderRadius: 12, paddingVertical: 12, alignItems: "center" },
  insightsRiskValue: { fontSize: 20, fontFamily: "Inter_700Bold" },
  insightsRiskLabel: { fontSize: 11, fontFamily: "Inter_500Medium", marginTop: 2 },
  insightsRecommendationText: { fontSize: 13, fontFamily: "Inter_400Regular", lineHeight: 18, marginBottom: 6 },
  insightsMemberName: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
  insightsMemberWarning: { fontSize: 12, fontFamily: "Inter_400Regular", lineHeight: 16 },
  insightsAlertRow: { paddingBottom: 10, marginBottom: 10 },
  insightsAlertMember: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
  insightsAlertMessage: { fontSize: 12, fontFamily: "Inter_400Regular", lineHeight: 16 },
  loadingText: { fontSize: 16, fontFamily: "Inter_500Medium" },
  iconBtn: { padding: 8, borderRadius: 8 },
  settingsOption: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 12, borderRadius: 12, borderWidth: 1, marginVertical: 8 },
  settingsOptionLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  settingsOptionText: { fontSize: 14, fontFamily: "Inter_600SemiBold", marginLeft: 8 },
});