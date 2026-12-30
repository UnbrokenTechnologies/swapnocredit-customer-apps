import { View, ActivityIndicator, StyleSheet } from "react-native";
import { colors } from "@/theme/tokens";

export default function IndexScreen() {
  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color={colors.white} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.navy900,
    alignItems: "center",
    justifyContent: "center",
  },
});
