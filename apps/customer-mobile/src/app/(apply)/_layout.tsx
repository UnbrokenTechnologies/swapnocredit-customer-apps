import { Stack } from "expo-router";
import { colors } from "@/theme/tokens";

export default function ApplyGroupLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.navy900 },
        headerTintColor: colors.white,
        headerTitleStyle: { fontWeight: "700" },
      }}
    >
      <Stack.Screen name="index" options={{ title: "Loan Application" }} />
    </Stack>
  );
}
