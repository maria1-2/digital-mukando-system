import React, { useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import { useAuth } from "@/context/AuthContext";
import { Contribution, Loan } from "@/context/GroupContext";
import { useGroup } from "@/context/GroupContext";
import { useColors } from "@/hooks/useColors";
import { Badge } from "@/components/Badge";

type Filter = "all" | "contributions" | "loans";

export default function StatementsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user, getApiBaseUrl, getAccessToken } = useAuth();
  const { contributions, loans } = useGroup();
  const [downloading, setDownloading] = useState(false);

  async function handleDownloadStatement() {
    if (downloading) return;
    setDownloading(true);
    try {
      const token = await getAccessToken();
      if (!token) {
        Alert.alert("Not authenticated", "Please log in again.");
        return;
      }
      const baseUrl = getApiBaseUrl();
      const filename = `mukando_statement_${Date.now()}.pdf`;
      const fileUri = `${FileSystem.cacheDirectory}${filename}`;
      const result = await FileSystem.downloadAsync(
        `${baseUrl}/member-statement/`,
        fileUri,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (result.status === 200) {
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(result.uri, {
            mimeType: "application/pdf",
            dialogTitle: "Mukando Statement",
            UTI: "com.adobe.pdf",
          });
        } else {
          Alert.alert("Saved", `Statement saved to ${result.uri}`);
        }
      } else {
        Alert.alert("Error", "Failed to generate statement. Please try again.");
      }
    } catch {
      Alert.alert("Error", "Could not download statement. Check your connection.");
    } finally {
      setDownloading(false);
    }
  }
  const [filter, setFilter] = useState<Filter>("all");
  const PAGE_SIZE = 20;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const myContribs = contributions.filter((c) => c.memberId === user?.id);
  const myLoans = loans.filter((l) => l.memberId === user?.id);

  type StatementItem =
    | (Contribution & { _type: "contribution" })
    | (Loan & { _type: "loan"; date: string });

  const allItems: StatementItem[] = [
    ...myContribs.map((c) => ({ ...c, _type: "contribution" as const })),
    ...myLoans.map((l) => ({ ...l, _type: "loan" as const, date: l.requestDate })),
  ].sort((a, b) => {
    const dateCompare = b.date.localeCompare(a.date);
    if (dateCompare !== 0) {
      return dateCompare;
    }

    return Number(b.id) - Number(a.id);
  });

  const filtered = filter === "contributions" ? allItems.filter((i) => i._type === "contribution") : filter === "loans" ? allItems.filter((i) => i._type === "loan") : allItems;

  // Reset visible window whenever the filter changes
  const visibleItems = useMemo(() => {
    setVisibleCount(PAGE_SIZE);
    return filtered.slice(0, PAGE_SIZE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  const displayedItems = filtered.slice(0, visibleCount);
  const hasMore = visibleCount < filtered.length;

  const totalContributed = myContribs.filter((c) => c.status === "completed").reduce((s, c) => s + c.amount, 0);
  const totalBorrowed = myLoans
    .filter((l) => l.status === "approved" || l.status === "repaid")
    .reduce((s, l) => s + l.amount, 0);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
        <TouchableOpacity onPress={() => router.replace("/(tabs)")} activeOpacity={0.7}>
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.foreground }]}>Statements</Text>
        <TouchableOpacity onPress={handleDownloadStatement} activeOpacity={0.7} disabled={downloading}>
          {downloading ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Feather name="download" size={22} color={colors.foreground} />
          )}
        </TouchableOpacity>
      </View>

      {/* Summary */}
      <View style={styles.summary}>
        <View style={[styles.summaryCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Feather name="trending-up" size={20} color={colors.primary} />
          <Text style={[styles.summaryLabel, { color: colors.mutedForeground }]}>Total Contributed</Text>
          <Text style={[styles.summaryValue, { color: colors.primary }]}>${totalContributed}</Text>
        </View>
        <View style={[styles.summaryCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Feather name="credit-card" size={20} color="#7c3aed" />
          <Text style={[styles.summaryLabel, { color: colors.mutedForeground }]}>Total Borrowed</Text>
          <Text style={[styles.summaryValue, { color: "#7c3aed" }]}>${totalBorrowed}</Text>
        </View>
      </View>

      {/* Filters */}
      <View style={[styles.filters, { borderBottomColor: colors.border }]}>
        {(["all", "contributions", "loans"] as Filter[]).map((f) => (
          <TouchableOpacity
            key={f}
            onPress={() => setFilter(f)}
            style={[styles.filterTab, { borderBottomColor: filter === f ? colors.primary : "transparent", borderBottomWidth: 2 }]}
            activeOpacity={0.7}
          >
            <Text style={[styles.filterText, { color: filter === f ? colors.primary : colors.mutedForeground }]}>
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <FlatList
        data={displayedItems}
        keyExtractor={(item) => `${item._type}-${item.id}`}
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}
        showsVerticalScrollIndicator={false}
        onEndReachedThreshold={0.3}
        onEndReached={() => {
          if (hasMore) setVisibleCount((c) => c + PAGE_SIZE);
        }}
        ListFooterComponent={
          hasMore ? (
            <View style={styles.loadingMore}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : filtered.length > PAGE_SIZE ? (
            <Text style={[styles.allLoaded, { color: colors.mutedForeground }]}>
              Showing all {filtered.length} records
            </Text>
          ) : null
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <Feather name="file-text" size={40} color={colors.mutedForeground} />
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>No records found</Text>
          </View>
        }
        renderItem={({ item }) => (
          <View style={[styles.transRow, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={[styles.transIcon, { backgroundColor: item._type === "contribution" ? "#dcfce7" : "#ede9fe" }]}>
              <Feather name={item._type === "contribution" ? "arrow-up" : "credit-card"} size={16} color={item._type === "contribution" ? "#166534" : "#7c3aed"} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.transTitle, { color: colors.foreground }]}>
                {item._type === "contribution" ? item.month : `Loan — ${item.purpose}`}
              </Text>
              <Text style={[styles.transDate, { color: colors.mutedForeground }]}>{item.date}</Text>
              {item._type === "contribution" && <Text style={[styles.transReceipt, { color: colors.mutedForeground }]}>{item.receiptNumber}</Text>}
            </View>
            <View style={{ alignItems: "flex-end", gap: 6 }}>
              <Text style={[styles.transAmount, { color: item._type === "contribution" ? "#166534" : colors.destructive }]}>
                {item._type === "contribution" ? `+$${item.amount}` : `-$${item.amount}`}
              </Text>
              <Badge
                label={item.status}
                variant={item.status === "completed" || item.status === "approved" || item.status === "repaid" ? "success" : item.status === "pending" ? "warning" : "error"}
              />
            </View>
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingBottom: 12 },
  title: { fontSize: 18, fontFamily: "Inter_700Bold" },
  summary: { flexDirection: "row", gap: 12, paddingHorizontal: 20, paddingBottom: 12 },
  summaryCard: { flex: 1, borderRadius: 14, padding: 14, gap: 4, borderWidth: 1, alignItems: "flex-start" },
  summaryLabel: { fontSize: 11, fontFamily: "Inter_400Regular" },
  summaryValue: { fontSize: 20, fontFamily: "Inter_700Bold", letterSpacing: -0.3 },
  filters: { flexDirection: "row", paddingHorizontal: 20, borderBottomWidth: 1 },
  filterTab: { paddingVertical: 10, paddingHorizontal: 16 },
  filterText: { fontSize: 14, fontFamily: "Inter_600SemiBold" },
  list: { paddingHorizontal: 20, paddingTop: 12, gap: 10 },
  transRow: { borderRadius: 14, padding: 14, flexDirection: "row", gap: 12, alignItems: "center", borderWidth: 1 },
  transIcon: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  transTitle: { fontSize: 14, fontFamily: "Inter_500Medium" },
  transDate: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 2 },
  transReceipt: { fontSize: 11, fontFamily: "Inter_400Regular" },
  transAmount: { fontSize: 15, fontFamily: "Inter_700Bold" },
  empty: { paddingTop: 60, alignItems: "center", gap: 12 },
  emptyText: { fontSize: 15, fontFamily: "Inter_500Medium" },
  loadingMore: { paddingVertical: 20, alignItems: "center" },
  allLoaded: { textAlign: "center", fontSize: 12, fontFamily: "Inter_400Regular", paddingVertical: 16 },
});
