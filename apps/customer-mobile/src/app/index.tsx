import { View, ActivityIndicator, StyleSheet } from "react-native";
import { Redirect } from "expo-router";
import { useAuth } from "@/contexts/AuthContext";
import { colors } from "@/theme/tokens";

export default function IndexScreen() {
  const { user, loading, isPasswordRecovery } = useAuth();

  if (loading) {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="large" color={colors.white} />
      </View>
    );
  }

  if (isPasswordRecovery) {
    return <Redirect href="/(auth)/reset-password" />;
  }
  if (!user) {
    return <Redirect href="/(auth)/welcome" />;
  }
  const isEmailVerified = Boolean(user.email_confirmed_at || user.confirmed_at);
  if (!isEmailVerified) {
    return <Redirect href="/(auth)/verify-email" />;
  }
  return <Redirect href="/(tabs)/home" />;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.navy900,
    alignItems: "center",
    justifyContent: "center",
  },
});
