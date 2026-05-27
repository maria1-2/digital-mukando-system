/**
 * GroupContext.tsx
 *
 * Provides ALL financial and social data for the Mukando savings group.
 * This is the second and larger of the two global contexts (AuthContext handles auth).
 *
 * Data flow:
 *   Backend (Django) → authenticatedRequest() → map Backend* types → set state
 *   Screen components read state → render UI
 *   Action functions (requestLoan, makeContribution, etc.) → POST/PATCH to API
 *     → triggerReload() → next poll picks up changes
 *
 * Polling architecture:
 *   A setInterval runs every LIVE_SYNC_INTERVAL_MS (5000 ms) to keep data fresh.
 *   The isSyncing guard prevents concurrent overlapping fetches.
 *   All 9 API calls in the sync loop are issued in parallel (Promise.all) so the
 *   total round trip is bounded by the slowest single request, not the sum.
 *
 * Error handling strategy:
 *   - During background polls: errors are silently swallowed; the last known state
 *     is kept so the UI doesn't flash empty on a transient network hiccup.
 *   - During user-triggered actions: errors are thrown so the calling screen can
 *     display a Toast message with the server's error detail.
 */
import React, { createContext, useContext, useEffect, useState } from "react";
import { useAuth, User } from "./AuthContext";

export type LoanStatus = "pending" | "approved" | "rejected" | "repaid";
export type PaymentStatus = "pending" | "completed" | "late";
export type InvestmentStatus = "active" | "complete";
export type ContributionCycle = "weekly" | "bi-weekly" | "monthly";

export interface GroupSettings {
  groupName: string;
  contributionAmount: number;
  contributionCycle: ContributionCycle;
  contributionWindowMonths?: number;
  interestRate: number;
  latePenaltyRate?: number;
  startDate?: string;
  endDate?: string;
  sessionStatus?: 'scheduled' | 'active' | 'closed' | 'suspended';
  sessionNotes?: string;
}

export interface Contribution {
  id: string;
  memberId: string;
  memberName: string;
  amount: number;
  date: string;
  month: string;
  status: PaymentStatus;
  receiptNumber: string;
}

export interface Loan {
  id: string;
  memberId: string;
  memberName: string;
  amount: number;
  interestRate: number;
  status: LoanStatus;
  requestDate: string;
  approvalDate?: string;
  dueDate?: string;
  totalRepayable: number;
  amountRepaid: number;
  purpose: string;
  duration?: string;
}

export interface LoanRepaymentRecord {
  id: string;
  loanId: string;
  amount: number;
  interestPortion: number;
  repaymentDate: string;
}

export interface InvestmentRecord {
  id: string;
  projectName: string;
  status: InvestmentStatus;
  category: string;
  startDate: string;
  targetCompletionDate?: string;
  completedDate?: string;
  budgetedCapital: number;
  estimatedProfit: number;
  actualRevenue?: number;
  actualExpenses?: number;
  actualProfit?: number;
  enteredBy: string;
  enteredDate: string;
  notes?: string;
}

export interface NewInvestmentProjectInput {
  projectName: string;
  category: string;
  budgetedCapital: number;
  estimatedProfit: number;
  targetCompletionDate?: string;
  startDate?: string;
  notes?: string;
  enteredBy: string;
}

export interface CompleteInvestmentProjectInput {
  actualRevenue: number;
  actualExpenses: number;
  completionNotes?: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderUsername: string;
  senderName: string;
  message: string;
  createdAt: string;
}

export interface ShareDistribution {
  id: string;
  memberId: string;
  memberName: string;
  shareAmount: number;
  loanRepaidFromShare: number;
  netReceived: number;
  distributedDate: string;
  notes?: string;
}

export interface ProceedsCalculation {
  contributionTotal: number;
  moneyAtHand: number;
  investmentPoolAvailable: number;
  totalProceeds: number;
  activeMembers: number;
  sharePerMember: number;
  memberShares: {
    memberId: string;
    memberName: string;
    shareAmount: number;
    outstandingLoan: number;
    loanRepaidFromShare: number;
    netReceived: number;
  }[];
}

export interface CreditScore {
  memberId: string;
  memberName: string;
  score: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  maxBorrowableAmount: number;
  contributionHistoryScore: number;
  paymentTimelinessScore: number;
  debtCapacityScore: number;
  currentLoanStatusScore: number;
  reasons: string[];
}

export interface LoanPrediction {
  loanId: string;
  memberId: string;
  memberName: string;
  probability: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  reasons: string[];
  creditScore: number;
  maxBorrowableAmount: number;
}

export interface Notification {
  id: string;
  memberId: string;
  title: string;
  message: string;
  type: "payment" | "loan" | "admin" | "general";
  date: string;
  read: boolean;
}

export interface GroupMember extends User {
  balance: number;
  totalContributions: number;
  missedPayments: number;
}

export interface FinancialPools {
  contributionTotal: number;
  contributionAvailable: number;
  moneyAtHand: number;
  loanedOut: number;
  interestCollected: number;
  investmentCapitalAllocated: number;
  investmentPoolAvailable: number;
}

interface GroupContextType {
  members: GroupMember[];
  contributions: Contribution[];
  loans: Loan[];
  repayments: LoanRepaymentRecord[];
  investments: InvestmentRecord[];
  notifications: Notification[];
  chatMessages: ChatMessage[];
  shareDistributions: ShareDistribution[];
  groupSettings: GroupSettings;
    getMemberCreditScore: (memberId: string) => Promise<CreditScore>;
    getLoanDefaultPrediction: (loanId: string) => Promise<LoanPrediction>;
  groupName: string;
  contributionAmount: number;
  contributionCycle: ContributionCycle;
  interestRate: number;
  updateGroupSettings: (settings: GroupSettings) => Promise<void>;
  getMemberBalance: (memberId: string) => number;
  getGroupContributionTotals: () => { count: number; amount: number };
  getMemberContributionTotals: (memberId: string) => { count: number; amount: number };
  getFinancialPools: () => FinancialPools;
  requestLoan: (memberId: string, memberName: string, amount: number, purpose: string, duration?: string) => Promise<void>;
  makeContribution: (memberId: string, memberName: string) => Promise<void>;
  repayLoan: (loanId: string, amount: number) => Promise<void>;
  approveLoan: (loanId: string) => Promise<void>;
  rejectLoan: (loanId: string) => Promise<void>;
  updateMemberStatus: (memberId: string, status: "active" | "suspended") => Promise<void>;
  updateMemberRole: (memberId: string, role: "member" | "admin") => Promise<void>;
  editMemberProfile: (memberId: string, data: { firstName?: string; lastName?: string; phone?: string; nationalId?: string; email?: string }) => Promise<void>;
  addInvestmentRecord: (record: NewInvestmentProjectInput) => Promise<void>;
  completeInvestmentProject: (investmentId: string, data: CompleteInvestmentProjectInput) => Promise<void>;
  calculateProceeds: () => Promise<ProceedsCalculation>;
  distributeShares: () => Promise<ShareDistribution[]>;
  markNotificationRead: (notifId: string) => void;
  getUnreadCount: (memberId: string) => number;
  sendChatMessage: (message: string) => Promise<void>;
}

const GroupContext = createContext<GroupContextType | undefined>(undefined);

const INITIAL_MEMBERS: GroupMember[] = [];
const INITIAL_CONTRIBUTIONS: Contribution[] = [];
const INITIAL_LOANS: Loan[] = [];
const INITIAL_REPAYMENTS: LoanRepaymentRecord[] = [];
const INITIAL_INVESTMENTS: InvestmentRecord[] = [];
const INITIAL_NOTIFICATIONS: Notification[] = [];
const INITIAL_CHAT_MESSAGES: ChatMessage[] = [];
const INITIAL_SHARE_DISTRIBUTIONS: ShareDistribution[] = [];

const INITIAL_GROUP_SETTINGS: GroupSettings = {
  groupName: "Mukando Savings Group",
  contributionAmount: 250,
  contributionCycle: "monthly",
  contributionWindowMonths: 3,
  interestRate: 10,
  latePenaltyRate: 2,
};

// Live sync interval: poll every 5 seconds to keep data current without websockets.
// 5 s is frequent enough for real-time group chat but doesn't overwhelm the server.
// For offline-first or battery-constrained scenarios, this could be increased.
const LIVE_SYNC_INTERVAL_MS = 5000;

// ── Backend response shape interfaces ────────────────────────────────────────
// All snake_case — mirror the Django REST Framework serializer field names.
// Each is immediately mapped to the camelCase exported interfaces above.
interface BackendMember {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string;
  national_id: string;
  role: "member" | "admin";
  status: "active" | "suspended";
  date_joined_group: string;
}

interface BackendContribution {
  id: number;
  member: number;
  member_name?: string;
  amount: string | number;
  month: string;
  payment_date: string;
  status: PaymentStatus;
  receipt_number: string;
}

interface BackendLoan {
  id: number;
  member: number;
  member_name?: string;
  amount: string | number;
  interest_rate: string | number;
  status: LoanStatus;
  purpose: string;
  request_date: string;
  approval_date?: string | null;
  due_date?: string | null;
  total_repayable: string | number;
  amount_repaid: string | number;
  duration?: string | null;
}

interface BackendRepayment {
  id: number;
  loan: number;
  amount: string | number;
  interest_portion: string | number;
  repayment_date: string;
}

interface BackendInvestment {
  id: number;
  project_name: string;
  status: InvestmentStatus;
  category: string;
  start_date: string;
  target_completion_date?: string | null;
  completed_date?: string | null;
  budgeted_capital: string | number;
  estimated_profit: string | number;
  actual_revenue?: string | number | null;
  actual_expenses?: string | number | null;
  actual_profit?: string | number | null;
  entered_by_name?: string;
  entered_date: string;
  notes?: string;
}

interface BackendNotification {
  id: number;
  member: number;
  title: string;
  message: string;
  notification_type: "payment" | "loan" | "admin" | "general";
  created_at: string;
  is_read: boolean;
}

interface BackendChatMessage {
  id: number;
  sender: number;
  sender_username: string;
  sender_name: string;
  message: string;
  created_at: string;
}

interface BackendGroupSettings {
  groupName: string;
  contributionAmount: string | number;
  contributionCycle: ContributionCycle;
  contributionWindowMonths?: string | number;
  interestRate: string | number;
  latePenaltyRate?: string | number;
  startDate?: string | null;
  endDate?: string | null;
  sessionStatus?: string;
  sessionNotes?: string;
}

interface BackendShareDistribution {
  id: number;
  member: number;
  member_name?: string;
  share_amount: string | number;
  loan_repaid_from_share: string | number;
  net_received: string | number;
  distributed_date: string;
  notes?: string;
}

interface BackendProceedsCalculation {
  contribution_total: string | number;
  money_at_hand?: string | number;
  investment_pool_available: string | number;
  total_proceeds: string | number;
  active_members: number;
  share_per_member: string | number;
  member_shares: Array<{
    member_id: number;
    member_name: string;
    share_amount: string | number;
    outstanding_loan: string | number;
    loan_repaid_from_share: string | number;
    net_received: string | number;
  }>;
}

interface BackendCreditScore {
  memberId: string;
  memberName: string;
  score: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  maxBorrowableAmount: string | number;
  contributionHistoryScore: number;
  paymentTimelinessScore: number;
  debtCapacityScore: number;
  currentLoanStatusScore: number;
  reasons: string[];
}

interface BackendLoanPrediction {
  loanId: string;
  memberId: string;
  memberName: string;
  probability: number;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  reasons: string[];
  creditScore: number;
  maxBorrowableAmount: string | number;
}

/**
 * toNumber
 * Safely converts any API string/number/null to a JS number.
 * Django REST Framework serializes DecimalField as strings (e.g. "250.00")
 * to preserve precision, so every financial value from the API needs this conversion.
 * Returns 0 for null/undefined/non-finite values to prevent NaN propagation in UI.
 */
function toNumber(value: string | number | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * extractErrorMessage
 * Extracts a human-readable error string from a DRF error response body.
 * DRF can return errors as: { detail: "..." } or { field: ["error"] } etc.
 * Tries in order: payload.detail → first array value of first key → first string value.
 * Falls back to the provided fallback string if nothing useful is found.
 */
function extractErrorMessage(payload: any, fallback: string) {
  if (!payload || typeof payload !== "object") {
    return fallback;
  }

  if (typeof payload.detail === "string" && payload.detail.trim()) {
    return payload.detail;
  }

  const firstKey = Object.keys(payload)[0];
  const firstValue = payload[firstKey];
  if (Array.isArray(firstValue) && firstValue.length > 0) {
    return String(firstValue[0]);
  }
  if (typeof firstValue === "string" && firstValue.trim()) {
    return firstValue;
  }

  return fallback;
}

/**
 * GroupProvider
 *
 * The provider component that wraps all screens needing financial data.
 * Mounted inside AuthProvider (_layout.tsx) so useAuth() is always available.
 *
 * State:
 *   members, contributions, loans, repayments — core financial records
 *   investments, notifications, chatMessages    — feature-specific data
 *   shareDistributions                         — session-end distribution records
 *   groupSettings                              — singleton admin config (rates, dates)
 *   reloadKey                                  — incrementing int; changing it triggers
 *                                               useEffect re-run which refetches all data
 */
export function GroupProvider({ children }: { children: React.ReactNode }) {
  const { user, authenticatedRequest } = useAuth();
  const [members, setMembers] = useState<GroupMember[]>(INITIAL_MEMBERS);
  const [contributions, setContributions] = useState<Contribution[]>(INITIAL_CONTRIBUTIONS);
  const [loans, setLoans] = useState<Loan[]>(INITIAL_LOANS);
  const [repayments, setRepayments] = useState<LoanRepaymentRecord[]>(INITIAL_REPAYMENTS);
  const [investments, setInvestments] = useState<InvestmentRecord[]>(INITIAL_INVESTMENTS);
  const [notifications, setNotifications] = useState<Notification[]>(INITIAL_NOTIFICATIONS);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(INITIAL_CHAT_MESSAGES);
  const [shareDistributions, setShareDistributions] = useState<ShareDistribution[]>(INITIAL_SHARE_DISTRIBUTIONS);
  const [groupSettings, setGroupSettings] = useState<GroupSettings>(INITIAL_GROUP_SETTINGS);
  const [reloadKey, setReloadKey] = useState(0);

  const { groupName, contributionAmount, contributionCycle, interestRate } = groupSettings;

  useEffect(() => {
    let isMounted = true;
    // isSyncing prevents concurrent overlapping fetches if a poll fires while
    // the previous one is still awaiting responses.
    let isSyncing = false;

    /**
     * loadRemoteData
     * Fetches all 9 data endpoints in parallel using Promise.all.
     * Each response is independently checked for .ok so a single failing
     * endpoint (e.g. chat is slow) doesn't abort all the others.
     *
     * Member balance is derived client-side from contributions rather than
     * storing it separately — this keeps it consistent with the filtered
     * contributions list and avoids a stale balance from the DB.
     *
     * The isMounted guard prevents setState calls after the component unmounts
     * (which would cause React's "can't update an unmounted component" warning).
     */
    async function loadRemoteData() {
      if (isSyncing) {
        return;
      }

      isSyncing = true;

      if (!user) {
        if (isMounted) {
          setMembers([]);
          setContributions([]);
          setLoans([]);
          setRepayments([]);
          setInvestments([]);
          setNotifications([]);
          setChatMessages([]);
          setGroupSettings(INITIAL_GROUP_SETTINGS);
        }
        isSyncing = false;
        return;
      }

      try {
        const [
          membersRes,
          contributionsRes,
          loansRes,
          repaymentsRes,
          investmentsRes,
          notificationsRes,
          chatMessagesRes,
          groupSettingsRes,
          shareDistributionsRes,
        ] = await Promise.all([
          authenticatedRequest("/members/"),
          authenticatedRequest("/contributions/"),
          authenticatedRequest("/loans/"),
          authenticatedRequest("/loan-repayments/"),
          authenticatedRequest("/investments/"),
          authenticatedRequest("/notifications/"),
          authenticatedRequest("/chat/messages/"),
          authenticatedRequest("/group-settings/"),
          authenticatedRequest("/share-distributions/"),
        ]);

        if (!isMounted) return;

        const backendContributions: Contribution[] = contributionsRes.ok
          ? ((await contributionsRes.json()) as BackendContribution[]).map((c) => ({
              id: String(c.id),
              memberId: String(c.member),
              memberName: c.member_name || "Member",
              amount: toNumber(c.amount),
              date: c.payment_date,
              month: c.month,
              status: c.status,
              receiptNumber: c.receipt_number,
            }))
          : [];

        const backendMembersRaw = membersRes.ok ? ((await membersRes.json()) as BackendMember[]) : [];
        const backendMembers: GroupMember[] = backendMembersRaw.map((member) => {
          const fullName = [member.first_name, member.last_name].filter(Boolean).join(" ").trim();
          const memberId = String(member.id);
          const memberContributions = backendContributions.filter(
            (c) => c.memberId === memberId && c.status === "completed",
          );

          return {
            id: memberId,
            name: fullName || member.username || member.email,
            email: member.email,
            phone: member.phone || "",
            role: member.role,
            status: member.status,
            nationalId: member.national_id || "",
            joinDate: member.date_joined_group,
            balance: memberContributions.reduce((sum, c) => sum + c.amount, 0),
            totalContributions: memberContributions.length,
            missedPayments: 0,
          };
        });

        const backendLoans: Loan[] = loansRes.ok
          ? ((await loansRes.json()) as BackendLoan[]).map((l) => ({
              id: String(l.id),
              memberId: String(l.member),
              memberName: l.member_name || "Member",
              amount: toNumber(l.amount),
              interestRate: toNumber(l.interest_rate),
              status: l.status,
              requestDate: l.request_date,
              approvalDate: l.approval_date || undefined,
              dueDate: l.due_date || undefined,
              totalRepayable: toNumber(l.total_repayable),
              amountRepaid: toNumber(l.amount_repaid),
              purpose: l.purpose,
              duration: l.duration || undefined,
            }))
          : [];

        const backendRepayments: LoanRepaymentRecord[] = repaymentsRes.ok
          ? ((await repaymentsRes.json()) as BackendRepayment[]).map((r) => ({
              id: String(r.id),
              loanId: String(r.loan),
              amount: toNumber(r.amount),
              interestPortion: toNumber(r.interest_portion),
              repaymentDate: r.repayment_date,
            }))
          : [];

        const backendInvestments: InvestmentRecord[] = investmentsRes.ok
          ? ((await investmentsRes.json()) as BackendInvestment[]).map((inv) => ({
              id: String(inv.id),
              projectName: inv.project_name,
              status: inv.status,
              category: inv.category,
              startDate: inv.start_date,
              targetCompletionDate: inv.target_completion_date || undefined,
              completedDate: inv.completed_date || undefined,
              budgetedCapital: toNumber(inv.budgeted_capital),
              estimatedProfit: toNumber(inv.estimated_profit),
              actualRevenue: inv.actual_revenue == null ? undefined : toNumber(inv.actual_revenue),
              actualExpenses: inv.actual_expenses == null ? undefined : toNumber(inv.actual_expenses),
              actualProfit: inv.actual_profit == null ? undefined : toNumber(inv.actual_profit),
              enteredBy: inv.entered_by_name || "",
              enteredDate: inv.entered_date,
              notes: inv.notes || undefined,
            }))
          : [];

        const backendNotifications: Notification[] = notificationsRes.ok
          ? ((await notificationsRes.json()) as BackendNotification[]).map((n) => ({
              id: String(n.id),
              memberId: String(n.member),
              title: n.title,
              message: n.message,
              type: n.notification_type,
              date: n.created_at.split("T")[0],
              read: n.is_read,
            }))
          : [];

        const backendChatMessages: ChatMessage[] = chatMessagesRes.ok
          ? ((await chatMessagesRes.json()) as BackendChatMessage[]).map((m) => ({
              id: String(m.id),
              senderId: String(m.sender),
              senderUsername: m.sender_username,
              senderName: m.sender_name,
              message: m.message,
              createdAt: m.created_at,
            }))
          : [];

        let groupSettingsValue: GroupSettings = INITIAL_GROUP_SETTINGS;
        if (groupSettingsRes.ok) {
          const settings = (await groupSettingsRes.json()) as BackendGroupSettings;
          groupSettingsValue = {
            groupName: settings.groupName,
            contributionAmount: toNumber(settings.contributionAmount),
            contributionCycle: settings.contributionCycle,
            contributionWindowMonths: toNumber(settings.contributionWindowMonths) || 3,
            interestRate: toNumber(settings.interestRate),
            latePenaltyRate: toNumber((settings as any).latePenaltyRate),
            startDate: settings.startDate || undefined,
            endDate: settings.endDate || undefined,
            sessionStatus: (settings.sessionStatus as any) || 'active',
            sessionNotes: settings.sessionNotes || '',
          };
        }

        const backendShareDistributions: ShareDistribution[] = shareDistributionsRes.ok
          ? ((await shareDistributionsRes.json()) as BackendShareDistribution[]).map((sd) => ({
              id: String(sd.id),
              memberId: String(sd.member),
              memberName: sd.member_name || "Member",
              shareAmount: toNumber(sd.share_amount),
              loanRepaidFromShare: toNumber(sd.loan_repaid_from_share),
              netReceived: toNumber(sd.net_received),
              distributedDate: sd.distributed_date,
              notes: sd.notes || undefined,
            }))
          : [];

        setContributions(backendContributions);
        setMembers(backendMembers);
        setLoans(backendLoans);
        setRepayments(backendRepayments);
        setInvestments(backendInvestments);
        setNotifications(backendNotifications);
        setChatMessages(backendChatMessages);
        setShareDistributions(backendShareDistributions);
        setGroupSettings(groupSettingsValue);
      } catch {
        // Keep last known state on transient network/server failures.
        // The UI continues to display stale data rather than going blank.
      } finally {
        isSyncing = false;
      }
    }

    loadRemoteData();

    // Start live sync interval. clearInterval is called in the cleanup
    // function to stop polling when the user logs out or the component unmounts.
    const syncInterval = setInterval(() => {
      loadRemoteData();
    }, LIVE_SYNC_INTERVAL_MS);

    return () => {
      isMounted = false;
      clearInterval(syncInterval);
    };
    // Re-run when the logged-in user changes (logout → login as different user)
    // or when triggerReload() increments reloadKey after a mutation.
  }, [user?.id, reloadKey]);

  /**
   * triggerReload
   * Increments reloadKey which triggers the useEffect dependency to re-run,
   * causing an immediate refetch of all data. Called after every mutation
   * (loan request, contribution, approval, etc.) so the UI reflects the change
   * on the next render cycle without waiting for the next 5-second poll.
   */
  function triggerReload() {
    setReloadKey((k) => k + 1);
  }

  async function updateGroupSettings(settings: GroupSettings) {
    const response = await authenticatedRequest("/group-settings/", {
      method: "PATCH",
      body: JSON.stringify(settings),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to update group settings."));
    }

    const updated = (await response.json()) as BackendGroupSettings;
    setGroupSettings({
      groupName: updated.groupName,
      contributionAmount: toNumber(updated.contributionAmount),
      contributionCycle: updated.contributionCycle,
      contributionWindowMonths: toNumber(updated.contributionWindowMonths) || 3,
      interestRate: toNumber(updated.interestRate),
      latePenaltyRate: toNumber((updated as any).latePenaltyRate),
      startDate: updated.startDate || undefined,
      endDate: updated.endDate || undefined,
      sessionStatus: (updated.sessionStatus as any) || 'active',
      sessionNotes: updated.sessionNotes || '',
    });
  }

  /**
   * getMemberBalance
   * Sum of all COMPLETED contributions for a member.
   * "completed" excludes pending and late-but-unpaid contributions.
   * Used to display the member's savings balance on the dashboard.
   */
  function getMemberBalance(memberId: string) {
    return contributions
      .filter((c) => c.memberId === memberId && c.status === "completed")
      .reduce((total, c) => total + c.amount, 0);
  }

  function getGroupContributionTotals() {
    const completed = contributions.filter((c) => c.status === "completed");
    return {
      count: completed.length,
      amount: completed.reduce((total, c) => total + c.amount, 0),
    };
  }

  function getMemberContributionTotals(memberId: string) {
    const completed = contributions.filter((c) => c.memberId === memberId && c.status === "completed");
    return {
      count: completed.length,
      amount: completed.reduce((total, c) => total + c.amount, 0),
    };
  }

  /**
   * getFinancialPools
   * Calculates the live breakdown of the group's funds from client-side state.
   * Used on the admin dashboard to show where all the money is allocated.
   *
   * Key formulas:
   *   loanedOut            = sum of principal still outstanding on approved loans
   *                          (amount_repaid caps at loan.amount to avoid over-counting)
   *   interestCollected    = sum of interest_portion from repayments on REPAID loans only
   *                          (partially repaid loans don't count yet — interest is
   *                          realised only when the loan is fully closed)
   *   investmentPoolAvailable = interestCollected
   *                           - activeInvestmentCapital   (committed but not yet returned)
   *                           + completedInvestmentProfit (realised returns)
   *   moneyAtHand          = contributionTotal
   *                        - loanedOut
   *                        + investmentPoolAvailable
   *                        - distributedSharesTotal       (already paid out this session)
   *                          (clamped to ≥ 0 to avoid showing negative balances)
   */
  function getFinancialPools(): FinancialPools {
    const contributionTotal = contributions
      .filter((c) => c.status === "completed")
      .reduce((total, c) => total + c.amount, 0);

    const approvedLoans = loans.filter((l) => l.status === "approved" || l.status === "repaid");

    const loanedOut = approvedLoans.reduce((total, loan) => {
      const principalRepaid = Math.min(loan.amountRepaid, loan.amount);
      const principalOutstanding = Math.max(loan.amount - principalRepaid, 0);
      return total + principalOutstanding;
    }, 0);

    const interestCollected = repayments.reduce((total, repayment) => {
      const loan = loans.find((candidate) => candidate.id === repayment.loanId);
      if (!loan || loan.status !== "repaid") {
        return total;
      }

      return total + repayment.interestPortion;
    }, 0);

    // Only count budgeted capital for active/approved investments
    // Completed investments contribute their actual profit instead
    const activeInvestmentCapital = investments
      .filter((inv) => inv.status !== "complete")
      .reduce((total, inv) => total + inv.budgetedCapital, 0);

    const completedInvestmentProfit = investments
      .filter((inv) => inv.status === "complete")
      .reduce((total, inv) => total + (inv.actualProfit ?? 0), 0);

    const investmentPoolAvailable = interestCollected - activeInvestmentCapital + completedInvestmentProfit;
    const distributedSharesTotal = shareDistributions.reduce((total, distribution) => total + distribution.shareAmount, 0);
    const moneyAtHand = Math.max(contributionTotal - loanedOut + investmentPoolAvailable - distributedSharesTotal, 0);

    return {
      contributionTotal,
      contributionAvailable: contributionTotal - loanedOut,
      moneyAtHand,
      loanedOut,
      interestCollected,
      investmentCapitalAllocated: activeInvestmentCapital,
      investmentPoolAvailable,
    };
  }

  /**
   * requestLoan
   * POSTs to /loans/ — backend validates 3 eligibility rules:
   *   1. No existing active (approved, not fully repaid) loans.
   *   2. Requested amount ≤ max_borrowable (derived from credit score).
   *   3. Group session must be active (not closed or suspended).
   * _memberId and _memberName params are unused here (backend derives from JWT)
   * but kept in the signature for backward compatibility with calling screens.
   */
  async function requestLoan(_memberId: string, _memberName: string, amount: number, purpose: string, duration: string = 'monthly') {
    const response = await authenticatedRequest("/loans/", {
      method: "POST",
      body: JSON.stringify({ amount, purpose, duration }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to submit loan request."));
    }

    triggerReload();
  }

  /**
   * makeContribution
   * Records the current month's contribution for the logged-in member.
   * Amount is always the group's contributionAmount setting (not variable).
   * Month label is derived client-side for the receipt; the backend also stamps it.
   * _memberId and _memberName are unused (server identifies member from JWT).
   */
  async function makeContribution(_memberId: string, _memberName: string) {
    const month = new Date().toLocaleString("default", { month: "long", year: "numeric" });
    const response = await authenticatedRequest("/contributions/", {
      method: "POST",
      body: JSON.stringify({
        amount: contributionAmount,
        month,
        status: "completed",
      }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to record contribution."));
    }

    triggerReload();
  }

  /**
   * repayLoan
   * POSTs a repayment to /loans/{id}/repay/.
   * Backend applies interest-first allocation: amount first covers outstanding
   * interest, then reduces principal.  Late penalty is added if past due_date.
   * The loan status is automatically set to 'repaid' when amount_repaid >= total_repayable.
   */
  async function repayLoan(loanId: string, amount: number) {
    const response = await authenticatedRequest(`/loans/${loanId}/repay/`, {
      method: "POST",
      body: JSON.stringify({ amount }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to record repayment."));
    }

    triggerReload();
  }

  /**
   * approveLoan
   * Admin-only action. Backend checks liquidity (contributionTotal > loanedOut + amount)
   * before approving. Sets loan status to 'approved' and calculates due_date.
   */
  async function approveLoan(loanId: string) {
    const response = await authenticatedRequest(`/loans/${loanId}/approve/`, {
      method: "POST",
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to approve loan."));
    }

    triggerReload();
  }

  async function rejectLoan(loanId: string) {
    const response = await authenticatedRequest(`/loans/${loanId}/reject/`, {
      method: "POST",
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to reject loan."));
    }

    triggerReload();
  }

  async function updateMemberStatus(memberId: string, status: "active" | "suspended") {
    const response = await authenticatedRequest(`/members/${memberId}/`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to update member status."));
    }

    triggerReload();
  }

  async function updateMemberRole(memberId: string, role: "member" | "admin") {
    const response = await authenticatedRequest(`/members/${memberId}/`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to update member role."));
    }

    triggerReload();
  }

  async function addInvestmentRecord(record: NewInvestmentProjectInput) {
    const response = await authenticatedRequest("/investments/", {
      method: "POST",
      body: JSON.stringify({
        project_name: record.projectName,
        category: record.category,
        start_date: record.startDate || new Date().toISOString().split("T")[0],
        target_completion_date: record.targetCompletionDate || null,
        budgeted_capital: record.budgetedCapital,
        estimated_profit: record.estimatedProfit,
        notes: record.notes || "",
      }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to create investment project."));
    }

    triggerReload();
  }

  async function completeInvestmentProject(investmentId: string, data: CompleteInvestmentProjectInput) {
    const response = await authenticatedRequest(`/investments/${investmentId}/complete/`, {
      method: "POST",
      body: JSON.stringify({
        actual_revenue: data.actualRevenue,
        actual_expenses: data.actualExpenses,
        completion_notes: data.completionNotes || "",
      }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to complete investment."));
    }

    triggerReload();
  }

  /**
   * calculateProceeds
   * Fetches the server-computed proceeds breakdown for the session close screen.
   * Returns total proceeds, per-member share amounts, and outstanding loan offsets.
   * Does NOT mutate state — this is a read-only calculation for display.
   */
  async function calculateProceeds(): Promise<ProceedsCalculation> {
    const response = await authenticatedRequest("/proceeds/calculate/", {
      method: "GET",
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to calculate proceeds."));
    }

    const payload = (await response.json()) as BackendProceedsCalculation;

    return {
      contributionTotal: toNumber(payload.contribution_total),
      moneyAtHand: toNumber(payload.money_at_hand),
      investmentPoolAvailable: toNumber(payload.investment_pool_available),
      totalProceeds: toNumber(payload.total_proceeds),
      activeMembers: Number(payload.active_members || 0),
      sharePerMember: toNumber(payload.share_per_member),
      memberShares: Array.isArray(payload.member_shares)
        ? payload.member_shares.map((share) => ({
            memberId: String(share.member_id),
            memberName: share.member_name,
            shareAmount: toNumber(share.share_amount),
            outstandingLoan: toNumber(share.outstanding_loan),
            loanRepaidFromShare: toNumber(share.loan_repaid_from_share),
            netReceived: toNumber(share.net_received),
          }))
        : [],
    };
  }

  /**
   * getMemberCreditScore
   * Fetches the 4-factor credit score for any member (admin can check any member;
   * regular members can only check their own from the backend permission layer).
   * Score factors: contribution_history (40%), payment_timeliness (30%),
   *                debt_capacity (20%), current_loan_status (10%).
   */
  async function getMemberCreditScore(memberId: string): Promise<CreditScore> {
    const response = await authenticatedRequest(`/members/${memberId}/credit-score/`, {
      method: "GET",
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to load credit score."));
    }

    const payload = (await response.json()) as BackendCreditScore;
    return {
      memberId: String(payload.memberId),
      memberName: payload.memberName,
      score: Number(payload.score || 0),
      riskLevel: payload.riskLevel,
      maxBorrowableAmount: toNumber(payload.maxBorrowableAmount),
      contributionHistoryScore: Number(payload.contributionHistoryScore || 0),
      paymentTimelinessScore: Number(payload.paymentTimelinessScore || 0),
      debtCapacityScore: Number(payload.debtCapacityScore || 0),
      currentLoanStatusScore: Number(payload.currentLoanStatusScore || 0),
      reasons: Array.isArray(payload.reasons) ? payload.reasons.map(String) : [],
    };
  }

  /**
   * getLoanDefaultPrediction
   * Fetches ML-based (or rule-based fallback) default probability for a specific loan.
   * Returns probability (0-100), riskLevel, and reason strings for the risk card UI.
   * The mlMethod field ('ml_model' | 'rule_based') is shown as a disclaimer on the UI.
   */
  async function getLoanDefaultPrediction(loanId: string): Promise<LoanPrediction> {
    const response = await authenticatedRequest(`/loans/${loanId}/default-prediction/`, {
      method: "GET",
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to load loan prediction."));
    }

    const payload = (await response.json()) as BackendLoanPrediction;
    return {
      loanId: String(payload.loanId),
      memberId: String(payload.memberId),
      memberName: payload.memberName,
      probability: Number(payload.probability || 0),
      riskLevel: payload.riskLevel,
      reasons: Array.isArray(payload.reasons) ? payload.reasons.map(String) : [],
      creditScore: Number(payload.creditScore || 0),
      maxBorrowableAmount: toNumber(payload.maxBorrowableAmount),
    };
  }

  /**
   * distributeShares
   * Admin-only action that triggers the session-end share distribution on the server.
   * Backend creates one ShareDistribution row per active member.
   * Outstanding loans are deducted from each member's share before net payout.
   * triggerReload() refreshes shareDistributions state after the call.
   */
  async function distributeShares(): Promise<ShareDistribution[]> {
    const response = await authenticatedRequest("/proceeds/distribute/", {
      method: "POST",
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to distribute shares."));
    }

    const result = (await response.json()) as { distributions: any[] };
    triggerReload();
    return result.distributions;
  }

  /**
   * markNotificationRead
   * Optimistic update: immediately flips the local read flag without waiting for
   * the server round trip. The server PATCH is fired in the background and any
   * failure is silently ignored (stale read state is acceptable here).
   */
  function markNotificationRead(notifId: string) {
    const target = notifications.find((n) => n.id === notifId);
    if (!target) {
      return;
    }

    authenticatedRequest(`/notifications/${notifId}/read/`, { method: "POST" }).catch(() => {
      // Ignore transient notification update failures.
    });

    setNotifications((prev) =>
      prev.map((n) => (n.id === notifId ? { ...n, read: true } : n)),
    );
  }

  /** Returns the count of unread notifications for a specific member (for badge display). */
  function getUnreadCount(memberId: string) {
    return notifications.filter((n) => n.memberId === memberId && !n.read).length;
  }

  async function editMemberProfile(
    memberId: string,
    data: { firstName?: string; lastName?: string; phone?: string; nationalId?: string; email?: string },
  ) {
    const response = await authenticatedRequest(`/members/${memberId}/`, {
      method: "PATCH",
      body: JSON.stringify({
        first_name: data.firstName,
        last_name: data.lastName,
        phone: data.phone,
        national_id: data.nationalId,
        email: data.email,
      }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Failed to update member profile."));
    }

    triggerReload();
  }

  async function editMemberProfile(
    memberId: string,
    data: { firstName?: string; lastName?: string; phone?: string; nationalId?: string; email?: string },
  ) {
    const response = await authenticatedRequest(`/members/${memberId}/`, {
      method: "PATCH",
      body: JSON.stringify({
        first_name: data.firstName,
        last_name: data.lastName,
        phone: data.phone,
        national_id: data.nationalId,
        email: data.email,
      }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Failed to update member profile."));
    }

    triggerReload();
  }

  /**
   * sendChatMessage
   * Posts a chat message to the group channel. Empty/whitespace messages are
   * rejected client-side to avoid sending blank messages to the server.
   * triggerReload() causes the chatMessages state to update on the next render.
   */
  async function sendChatMessage(message: string) {
    const trimmed = message.trim();
    if (!trimmed) {
      return;
    }

    const response = await authenticatedRequest("/chat/messages/", {
      method: "POST",
      body: JSON.stringify({ message: trimmed }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({} as Record<string, any>));
      throw new Error(extractErrorMessage(payload, "Unable to send chat message."));
    }

    triggerReload();
  }

  return (
    <GroupContext.Provider
      value={{
        members,
        contributions,
        loans,
        repayments,
        investments,
        notifications,
        chatMessages,
        shareDistributions,
        groupSettings,
        getMemberCreditScore,
        getLoanDefaultPrediction,
        groupName,
        contributionAmount,
        contributionCycle,
        interestRate,
        updateGroupSettings,
        getMemberBalance,
        getGroupContributionTotals,
        getMemberContributionTotals,
        getFinancialPools,
        requestLoan,
        makeContribution,
        repayLoan,
        approveLoan,
        rejectLoan,
        updateMemberStatus,
        updateMemberRole,
        editMemberProfile,
        addInvestmentRecord,
        completeInvestmentProject,
        calculateProceeds,
        distributeShares,
        markNotificationRead,
        getUnreadCount,
        sendChatMessage,
      }}
    >
      {children}
    </GroupContext.Provider>
  );
}

export function useGroup() {
  const ctx = useContext(GroupContext);
  if (!ctx) throw new Error("useGroup must be used within GroupProvider");
  return ctx;
}
