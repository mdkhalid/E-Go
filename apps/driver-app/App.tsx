import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

/**
 * Phase 0 driver shell. Phase 1 fills in: guided KYC onboarding, duty toggle
 * with live location pings (dev build — background location, STACK §3),
 * band-clamped quoting, trip flow, earnings/history.
 */
export default function App() {
  const [onDuty, setOnDuty] = useState(false);
  return (
    <View style={styles.container}>
      <Text style={styles.title}>E-Go Driver</Text>
      <Text style={styles.body}>Quote inside the fair band. Fare locked before the trip — never at drop.</Text>
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: onDuty }}
        onPress={() => setOnDuty((v) => !v)}
        style={[styles.dutyButton, onDuty ? styles.dutyOn : styles.dutyOff]}
      >
        <Text style={styles.dutyText}>{onDuty ? "On duty" : "Go on duty"}</Text>
      </Pressable>
      <Text style={styles.hint}>Phase 0 shell — duty state is local only until Phase 1 presence.</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 16 },
  title: { fontSize: 28, fontWeight: "700" },
  body: { fontSize: 16, textAlign: "center" },
  dutyButton: { borderRadius: 999, paddingVertical: 14, paddingHorizontal: 36 },
  dutyOn: { backgroundColor: "#dc2626" },
  dutyOff: { backgroundColor: "#059669" },
  dutyText: { color: "#ffffff", fontSize: 17, fontWeight: "700" },
  hint: { fontSize: 13, color: "#6b7280", textAlign: "center" },
});
