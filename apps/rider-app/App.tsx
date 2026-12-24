import { StatusBar } from "expo-status-bar";
import { StyleSheet, Text, View } from "react-native";

/**
 * Phase 0 rider shell. Phase 1 fills in: OTP login, pickup/drop pins with
 * saved places, fare card with the price-lock promise, bounded bargaining,
 * live tracking, chat/masked calls, history (FEATURES §1).
 */
export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>E-Go Rider</Text>
      <Text style={styles.body}>Fixed fare agreed before the trip — same at drop, whatever the traffic.</Text>
      <Text style={styles.hint}>Phase 0 shell — booking flows land in Phase 1.</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 },
  title: { fontSize: 28, fontWeight: "700" },
  body: { fontSize: 16, textAlign: "center" },
  hint: { fontSize: 13, color: "#6b7280", textAlign: "center" },
});
