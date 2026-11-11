import React, { useState } from "react";
import { Image, Linking, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { attachmentName, isImageAttachment, previewBoxSize, type GiovAttachment } from "../attachments";
import { useGiovChatStrings } from "../i18n";

export interface AttachmentListProps {
  attachments: GiovAttachment[];
  /** Adds the download credential to a stored attachment URL. */
  resolveUrl: (url: string) => string;
  dark: boolean;
  /** The bubble's text colour, for file rows. */
  textColor: string;
}

function open(url: string) {
  if (/^https?:\/\//i.test(url)) void Linking.openURL(url).catch(() => undefined);
}

/** Images inline in a box of their final shape (the placeholder shows until they load); other files as rows. */
export function AttachmentList({ attachments, resolveUrl, dark, textColor }: AttachmentListProps) {
  const strings = useGiovChatStrings();
  return (
    <View style={styles.list}>
      {attachments.map((attachment, index) => {
        const url = resolveUrl(attachment.url);
        const name = attachmentName(attachment) || (isImageAttachment(attachment) ? strings.image : strings.attachment);
        return isImageAttachment(attachment)
          ? <AttachmentImage key={`${attachment.url}-${index}`} attachment={attachment} url={url} name={name} dark={dark} />
          : (
            <TouchableOpacity
              key={`${attachment.url}-${index}`}
              style={[styles.file, { borderColor: dark ? "rgba(255,255,255,0.18)" : "rgba(0,0,0,0.12)" }]}
              onPress={() => open(url)}
              accessibilityRole="link"
              accessibilityLabel={strings.openAttachment(name)}
            >
              <Text style={[styles.fileIcon, { color: textColor }]}>⎙</Text>
              <Text style={[styles.fileName, { color: textColor }]} numberOfLines={1}>{name}</Text>
            </TouchableOpacity>
          );
      })}
    </View>
  );
}

function AttachmentImage({ attachment, url, name, dark }: { attachment: GiovAttachment; url: string; name: string; dark: boolean }) {
  const strings = useGiovChatStrings();
  const [loaded, setLoaded] = useState(false);
  // A failed load is tied to its URL: a renewed credential gives a new URL, and the image loads again.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const failed = failedUrl === url;
  const box = previewBoxSize(attachment.preview) ?? { width: 200, height: 150 };
  return (
    <TouchableOpacity onPress={() => open(url)} accessibilityRole="imagebutton" accessibilityLabel={strings.openAttachment(name)}>
      <View style={[styles.imageBox, box, { backgroundColor: dark ? "#1f1f1f" : "#ececec" }]}>
        {attachment.preview?.thumb && !loaded && (
          <Image source={{ uri: attachment.preview.thumb }} style={styles.fill} blurRadius={6} accessible={false} />
        )}
        <Image key={url} source={{ uri: url }} style={styles.fill} resizeMode="cover" accessible={false}
          onLoad={() => { setLoaded(true); setFailedUrl(null); }} onError={() => setFailedUrl(url)} />
        {failed && <Text style={[styles.unavailable, { color: dark ? "#d4d4d4" : "#404040" }]}>{strings.imageUnavailable}</Text>}
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  list: { gap: 6, marginBottom: 4 },
  imageBox: { borderRadius: 10, overflow: "hidden" },
  fill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  unavailable: { position: "absolute", left: 8, right: 8, bottom: 8, fontSize: 12, textAlign: "center" },
  file: { flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, maxWidth: 240 },
  fileIcon: { fontSize: 16 },
  fileName: { fontSize: 13, flexShrink: 1, textDecorationLine: "underline" },
});
