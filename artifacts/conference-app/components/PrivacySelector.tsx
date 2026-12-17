import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useColors } from "@/hooks/useColors";
import { CONSENT_COPIES_NOTE, CONSENT_FOOTER, CONSENT_HEADING, PRIVACY_OPTIONS, type PrivacyLevel } from "@/utils/privacy";

/**
 * The consent text and the three-level choice (Release 2 spec 5.4), word for
 * word. Shown when claiming a badge and on the Privacy screen.
 */
export default function PrivacySelector({ value, onChange }: { value: PrivacyLevel; onChange: (level: PrivacyLevel) => void }) {
  const colors = useColors();
  return (
    <View style={{ gap: 12 }}>
      <Text style={[styles.heading, { color: colors.foreground }]}>{CONSENT_HEADING}</Text>
      <View accessibilityRole="radiogroup" style={{ gap: 10 }}>
        {PRIVACY_OPTIONS.map((option) => {
          const selected = option.level === value;
          return (
            <Pressable
              key={option.level}
              onPress={() => onChange(option.level)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={`${option.title}: ${option.description}`}
              style={[
                styles.option,
                {
                  backgroundColor: selected ? colors.primary + "12" : colors.card,
                  borderColor: selected ? colors.primary : colors.border,
                },
              ]}
            >
              <Ionicons
                name={selected ? "radio-button-on" : "radio-button-off"}
                size={22}
                color={selected ? colors.primary : colors.mutedForeground}
              />
              <Text style={[styles.optionText, { color: colors.foreground }]}>
                <Text style={{ fontWeight: "700" }}>{option.title}:</Text> {option.description}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.footer, { color: colors.mutedForeground }]}>{CONSENT_FOOTER}</Text>
      <Text style={[styles.footer, { color: colors.mutedForeground }]}>{CONSENT_COPIES_NOTE}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { fontSize: 17, fontWeight: "700" },
  option: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 14, borderRadius: 14, borderWidth: 1.5 },
  optionText: { flex: 1, fontSize: 14, lineHeight: 20 },
  footer: { fontSize: 13, lineHeight: 19 },
});
