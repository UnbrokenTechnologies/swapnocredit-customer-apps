import React, { useCallback } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, ReceiptText } from "lucide-react-native";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { Card, SkeletonBox, StatusBadge } from "@/components/ui/Primitives";
import { useAuth } from "@/contexts/AuthContext";
import { fetchCustomerLoans } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { formatINR, formatTimestampIST } from "@/domain/loanCalculations";
import { colors, spacing } from "@/theme/tokens";

interface CrossLoanPayment {
  id: string;
  loan_id: string;
  amount: number;
  principal_portion: number;
  interest_portion: number;
  payment_date: string;
  payment_method: string | null;
  status: string;
}

export default function AllPaymentsScreen() {
  const router = useRouter();
  const { user } = useAuth();

  const loansQ = useQuery({
    queryKey: ["loans", user?.id],
    enabled: Boolean(user?.id),
    queryFn: fetchCustomerLoans,
  });

  const paymentsQ = useQuery({
    queryKey: ["all-payments", user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("loan_payments")
        .select("id, loan_id, amount, principal_portion, interest_portion, payment_date, payment_method, status")
        .order("payment_date", { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as CrossLoanPayment[];
    },
  });

  useFocusEffect(
    useCallback(() => {
      void loansQ.refetch();
      void paymentsQ.refetch();
    }, [loansQ, paymentsQ])
  );

  const loanMap = new Map((loansQ.data ?? []).map((l) => [l.id, l]));

  return (
    <ScreenContainer refreshing={paymentsQ.isRefetching} onRefresh={() => void paymentsQ.refetch()}>
      {paymentsQ.isPending ? (
        <SkeletonBox height={120} />
      ) : (paymentsQ.data ?? []).length === 0 ? (
        <Card>
          <Text style={styles.title}>No Recorded Payments</Text>
          <Text style={styles.muted}>Payments collected by authorised Swapno Credit staff appear here automatically.</Text>
        </Card>
      ) : (
        (paymentsQ.data ?? []).map((p) => {
          const loan = loanMap.get(p.loan_id);
          const isPending = p.status === "pending";
          return (
            <Pressable key={p.id} onPress={() => router.push(`/(protected)/loans/${p.loan_id}`)}>
              <Card>
                <View style={styles.rowBetween}>
                  <View style={styles.left}>
                    <ReceiptText size={18} color={isPending ? colors.warning : colors.green600} />
                    <Text style={styles.amount}>{formatINR(p.amount)}</Text>
                  </View>
                  <StatusBadge
                    label={isPending ? "PENDING INTEREST" : "PAID"}
                    tone={isPending ? "warning" : "success"}
                  />
                </View>
                <Text style={styles.muted}>
                  Loan: {loan?.loan_code ?? p.loan_id.slice(0, 8)} · {formatTimestampIST(p.payment_date)}
                </Text>
                <View style={styles.rowBetween}>
                  <Text style={styles.muted}>
                    Principal {formatINR(p.principal_portion)} · Interest {formatINR(p.interest_portion)}
                  </Text>
                  <ChevronRight size={18} color={colors.textMuted} />
                </View>
              </Card>
            </Pressable>
          );
        })
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  left: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  amount: {
    fontSize: 18,
    fontWeight: "800",
    color: colors.textPrimary,
  },
  muted: {
    fontSize: 13,
    color: colors.textSecondary,
  },
});
