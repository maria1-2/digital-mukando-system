import React from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useAuth } from "@/context/AuthContext";
import { useGroup } from "@/context/GroupContext";
import { useColors } from "@/hooks/useColors";

export default function ChatScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { chatMessages, sendChatMessage } = useGroup();
  const [message, setMessage] = React.useState("");
  const [sending, setSending] = React.useState(false);

  const messages = [...chatMessages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  async function onSend() {
    const trimmed = message.trim();
    if (!trimmed || sending) {
      return;
    }

    try {
      setSending(true);
      await sendChatMessage(trimmed);
      setMessage("");
    } finally {
      setSending(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 8 : 0}
    >
      <View style={[styles.header, { paddingTop: insets.top + 16, borderBottomColor: colors.border }]}> 
        <TouchableOpacity onPress={() => router.replace("/(tabs)")} activeOpacity={0.7}>
          <Feather name="arrow-left" size={22} color={colors.foreground} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: colors.foreground }]}>Group Chat</Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>Everyone in the Mukando group can post here</Text>
        </View>
        <View style={{ width: 22 }} />
      </View>

      <FlatList
        data={messages}
        keyExtractor={(item) => item.id}
        inverted
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 16 }]}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Feather name="message-circle" size={40} color={colors.mutedForeground} />
            <Text style={[styles.emptyTitle, { color: colors.foreground }]}>No messages yet</Text>
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>Start the conversation for your group.</Text>
          </View>
        }
        renderItem={({ item }) => {
          const isMine = item.senderId === user?.id;
          return (
            <View style={[styles.messageRow, isMine ? styles.myRow : styles.otherRow]}>
              <View
                style={[
                  styles.messageCard,
                  {
                    backgroundColor: isMine ? colors.primary : colors.card,
                    borderColor: isMine ? colors.primary : colors.border,
                  },
                ]}
              >
                <View style={styles.metaRow}>
                  <Text style={[styles.sender, { color: isMine ? "#fff" : colors.foreground }]}> 
                    {item.senderName}
                  </Text>
                  <Text style={[styles.handle, { color: isMine ? "rgba(255,255,255,0.75)" : colors.mutedForeground }]}>@
                    {item.senderUsername}
                  </Text>
                </View>
                <Text style={[styles.messageText, { color: isMine ? "#fff" : colors.foreground }]}>{item.message}</Text>
                <Text style={[styles.timestamp, { color: isMine ? "rgba(255,255,255,0.75)" : colors.mutedForeground }]}> 
                  {formatChatTime(item.createdAt)}
                </Text>
              </View>
            </View>
          );
        }}
        inverted
      />

      <View style={[styles.composerWrap, { paddingBottom: insets.bottom + 12, borderTopColor: colors.border, backgroundColor: colors.background }]}>
        <View style={[styles.composer, { backgroundColor: colors.card, borderColor: colors.border }]}> 
          <TextInput
            value={message}
            onChangeText={setMessage}
            placeholder="Write a message to the group..."
            placeholderTextColor={colors.mutedForeground}
            style={[styles.input, { color: colors.foreground }]}
            multiline
          />
          <TouchableOpacity
            onPress={onSend}
            activeOpacity={0.8}
            disabled={sending || !message.trim()}
            style={[
              styles.sendBtn,
              { backgroundColor: sending || !message.trim() ? colors.secondary : colors.primary },
            ]}
          >
            <Feather name="send" size={16} color="#fff" />
          </TouchableOpacity>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

function formatChatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingBottom: 16,
    borderBottomWidth: 1,
    gap: 12,
  },
  title: { fontSize: 20, fontFamily: "Inter_700Bold" },
  subtitle: { fontSize: 12, fontFamily: "Inter_400Regular", marginTop: 4 },
  list: { paddingHorizontal: 20, paddingTop: 16, gap: 12 },
  empty: { paddingTop: 80, alignItems: "center", gap: 10 },
  emptyTitle: { fontSize: 16, fontFamily: "Inter_700Bold" },
  emptyText: { fontSize: 13, fontFamily: "Inter_400Regular", textAlign: "center", maxWidth: 240 },
  messageRow: { flexDirection: "row" },
  myRow: { justifyContent: "flex-end" },
  otherRow: { justifyContent: "flex-start" },
  messageCard: {
    maxWidth: "84%",
    minWidth: 180,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  metaRow: { flexDirection: "row", justifyContent: "space-between", gap: 10, alignItems: "center" },
  sender: { fontSize: 14, fontFamily: "Inter_700Bold", flexShrink: 1 },
  handle: { fontSize: 11, fontFamily: "Inter_500Medium" },
  messageText: { fontSize: 14, fontFamily: "Inter_400Regular", lineHeight: 20 },
  timestamp: { fontSize: 11, fontFamily: "Inter_400Regular" },
  composerWrap: {
    borderTopWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  composer: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 10,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 10,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    fontSize: 14,
    fontFamily: "Inter_400Regular",
    paddingVertical: 6,
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
});
