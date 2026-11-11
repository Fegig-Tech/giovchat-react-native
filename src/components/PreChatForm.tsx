import React, { useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import type { GiovChatContact, RequestUserInfo } from "../types";
import { useWidgetStyles } from "./WidgetStyles";
import { useGiovChatStrings } from "../i18n";
import { textOn } from "../color";

export interface PreChatFormProps {
  fields: RequestUserInfo;
  primaryColor: string;
  dark: boolean;
  initialValues?: GiovChatContact;
  onSubmit: (info: GiovChatContact) => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function PreChatForm({
  fields,
  primaryColor,
  dark,
  initialValues,
  onSubmit,
}: PreChatFormProps) {
  const custom = useWidgetStyles();
  const strings = useGiovChatStrings();
  const [firstName, setFirstName] = useState(initialValues?.firstName ?? "");
  const [lastName, setLastName] = useState(initialValues?.lastName ?? "");
  const [email, setEmail] = useState(initialValues?.email ?? "");
  const [phone, setPhone] = useState(initialValues?.phone ?? "");

  const bg = dark ? "#111" : "#fff";
  const textColor = dark ? "#f0f0f0" : "#111";
  const labelColor = dark ? "#aaa" : "#555";
  const inputBg = dark ? "#1c1c1c" : "#fafafa";
  const inputBorder = dark ? "#333" : "#e5e5e5";
  const placeholderColor = custom.hint.color ?? (dark ? "#555" : "#c0c0c0");

  const isValid =
    (!fields.firstName || firstName.trim().length > 0) &&
    (!fields.lastName || lastName.trim().length > 0) &&
    (!fields.email || EMAIL_RE.test(email.trim())) &&
    (!fields.phone || phone.trim().length > 0);

  const handleSubmit = () => {
    if (!isValid) return;
    onSubmit({
      firstName: firstName.trim() || undefined,
      lastName: lastName.trim() || undefined,
      email: email.trim() || undefined,
      phone: phone.trim() || undefined,
    });
  };

  const inputStyle = [
    styles.input,
    { color: textColor, backgroundColor: inputBg, borderColor: inputBorder },
    custom.input,
  ];

  return (
    <ScrollView
      style={[styles.scroll, { backgroundColor: bg }, custom.form]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.heading, { color: textColor }, custom.formTitle]}>{strings.preChatTitle}</Text>

      {fields.firstName && (
        <View style={styles.field}>
          <Text style={[styles.label, { color: labelColor }, custom.label]}>{strings.required(strings.firstName)}</Text>
          <TextInput
            style={inputStyle}
            value={firstName}
            accessibilityLabel={strings.required(strings.firstName)}
            onChangeText={setFirstName}
            placeholder={strings.firstName}
            placeholderTextColor={placeholderColor}
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="next"
          />
        </View>
      )}

      {fields.lastName && (
        <View style={styles.field}>
          <Text style={[styles.label, { color: labelColor }, custom.label]}>{strings.required(strings.lastName)}</Text>
          <TextInput
            style={inputStyle}
            value={lastName}
            accessibilityLabel={strings.required(strings.lastName)}
            onChangeText={setLastName}
            placeholder={strings.lastName}
            placeholderTextColor={placeholderColor}
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="next"
          />
        </View>
      )}

      {fields.email && (
        <View style={styles.field}>
          <Text style={[styles.label, { color: labelColor }, custom.label]}>{strings.required(strings.email)}</Text>
          <TextInput
            style={inputStyle}
            value={email}
            accessibilityLabel={strings.required(strings.email)}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor={placeholderColor}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="next"
          />
        </View>
      )}

      {fields.phone && (
        <View style={styles.field}>
          <Text style={[styles.label, { color: labelColor }, custom.label]}>{strings.required(strings.phone)}</Text>
          <TextInput
            style={inputStyle}
            value={phone}
            accessibilityLabel={strings.required(strings.phone)}
            onChangeText={setPhone}
            placeholder="+1 555 000 0000"
            placeholderTextColor={placeholderColor}
            keyboardType="phone-pad"
            returnKeyType="done"
          />
        </View>
      )}

      <TouchableOpacity
        style={[
          styles.submitBtn,
          { backgroundColor: primaryColor },
          custom.button,
          !isValid && styles.submitBtnDisabled,
        ]}
        onPress={handleSubmit}
        disabled={!isValid}
        accessibilityRole="button"
        accessibilityLabel={strings.startChat}
      >
        <Text style={[styles.submitBtnText, { color: textOn(custom.button.backgroundColor ?? primaryColor) }, custom.buttonText]}>{strings.startChat}</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: 20, flexGrow: 1 },
  heading: { fontSize: 18, fontWeight: "700", marginBottom: 24 },
  field: { marginBottom: 16 },
  label: { fontSize: 13, fontWeight: "600", marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
  },
  submitBtn: {
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 8,
  },
  submitBtnDisabled: { opacity: 0.45 },
  submitBtnText: { color: "#fff", fontWeight: "700", fontSize: 15 },
});
