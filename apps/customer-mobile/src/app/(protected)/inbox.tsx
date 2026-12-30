import React, { useCallback } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react-native";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, SkeletonBox, StatusBadge } from "@/components/ui/Primitives";
import { useAuth } from "@/contexts/AuthContext";
import { fetchCustomerNotifications, markNotificationRead, type CustomerNotificationRecord } from "@/lib/api";
import { formatTimestampIST } from "@/domain/loanCalculations";
import { colors, spacing } from "@/theme/tokens";

export default function InboxScreen() {
  const router = useRouter();
  const { user } = useAuth();

  const notifQ = useQuery({
    queryKey: ["notifications", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchCustomerNotifications,
  });

  useFocusEffect(
    useCallback(() => {
      void notifQ.refetch();
    }, [notifQ])
  );

  const openItem = async (item: CustomerNotificationRecord) => {
    if (!item.read_at) {
      await markNotificationRead(item.id).catch(() => undefined);
      void notifQ.refetch();
    }
    if (item.entity_type === "application" && item.entity_id) {
      router.push(`/(protected)/applications/${item.entity_id}`);
    } else if (item.entity_type === "loan" && item.entity_id) {
      router.push(`/(protected)/loans/${item.entity_id}`);
    } else if (item.entity_type === "payment") {
      router.push("/(protected)/payments");
    }
  };

  return (
    <ScreenContainer refreshing={notifQ.isRefetching} onRefresh={() => void notifQ.refetch()}>
      {notifQ.isPending ? (
        <SkeletonBox height={100} />
      ) : (notifQ.data ?? []).length === 0 ? (
        <Card style={styles.emptyCard}>
          <Bell size={28} color={colors.textMuted} />
          <Text style={styles.title}>No Notifications Yet</Text>
          <Text style={styles.muted}>Updates about submissions, document corrections, decisions, and EMIs appear here.</Text>
        </Card>
      ) : (
        (notifQ.data ?? []).map((item) => (
          <Pressable key={item.id} onPress={() => void openItem(item)}>
            <Card style={!item.read_at ? styles.unreadCard : undefined}>
              <View style={styles.rowBetween}>
                <Text style={styles.title}>{item.title}</Text>
                {!item.read_at ? <StatusBadge label="NEW" tone="success" /> : null}
              </View>
              <Text style={styles.muted}>{item.body}</Text>
              <Text style={styles.time}>{formatTimestampIST(item.created_at)}</Text>
            </Card>
          </Pressable>
        ))
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  emptyCard: {
    alignItems: "center",
    padding: spacing.xxl,
  },
  unreadCard: {
    backgroundColor: colors.navy50,
    borderColor: colors.navy100,
  },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  title: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.textPrimary,
    flex: 1,
  },
  muted: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  time: {
    fontSize: 11,
    color: colors.textMuted,
  },
});
