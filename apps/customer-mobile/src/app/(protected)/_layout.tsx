import { Stack } from "expo-router";
import { colors } from "@/theme/tokens";

export default function ProtectedLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.navy900 },
        headerTintColor: colors.white,
        headerTitleStyle: { fontWeight: "700" },
      }}
    >
      <Stack.Screen name="applications/[id]" options={{ title: "Application Details" }} />
      <Stack.Screen name="loans/[id]" options={{ title: "Loan Details" }} />
      <Stack.Screen name="payments" options={{ title: "Payment History" }} />
      <Stack.Screen name="inbox" options={{ title: "Notifications" }} />
      <Stack.Screen name="link-member" options={{ title: "Link Member Profile" }} />
      <Stack.Screen name="legal" options={{ title: "Privacy, Terms & Deletion" }} />
    </Stack>
  );
}
