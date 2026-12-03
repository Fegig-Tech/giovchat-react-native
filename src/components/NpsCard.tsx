import React, { useEffect, useState } from "react";
import { Text, TextInput, TouchableOpacity, View } from "react-native";
import type { GiovNpsBlock } from "../types";
import { useGiovChatStrings } from "../i18n";
import { GiovChatError } from "../errors";
import { MAX_NPS_COMMENT, npsFailure, npsPhase } from "../nps";
import { textOn } from "../color";

/**
 * The NPS survey card (an `nps` block): the numbers 0 to 10, then an optional comment. The question is the message text
 * above it. Like the rating card it keeps the pick on screen while the answer is on its way and takes it back, with a short
 * message, when it fails.
 */
const SCORES = Array.from({ length: 11 }, (_, n) => n);

export type NpsFn = (requestId: string, score: number, comment: string) => Promise<void>;

export interface NpsCardProps {
  block: GiovNpsBlock;
  primaryColor: string;
  dark: boolean;
  /** Without it the card is read-only. */
  onAnswer?: NpsFn;
  testIDPrefix?: string;
}

export function NpsCard({ block, primaryColor, dark, onAnswer, testIDPrefix = "giov-nps" }: NpsCardProps) {
  const strings = useGiovChatStrings();
  const [now, setNow] = useState(() => Date.now());
  const [pick, setPick] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState<{ score: number; comment: string } | null>(null);
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(false);

  // Read-only from `closesAt` on, without waiting for another render.
  useEffect(() => {
    const wait = block.closesAt - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(wait, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [block.closesAt, now]);

  const ink = dark ? "#f0f0f0" : "#111";
  const quiet = dark ? "#aaa" : "#555";
  const border = dark ? "#3a3a3a" : "#d4d4d4";
  const closed = locked || npsPhase(block, now) === "closed";
  const score = pending?.score ?? block.score;
  const text = pending ? pending.comment : block.comment;

  if (score !== undefined && !editing) {
    return (
      <View testID={`${testIDPrefix}-done`} accessibilityRole="summary" accessibilityLabel={`${strings.yourRating}: ${strings.npsScore(score)}`} style={{ marginTop: 8, gap: 6 }}>
        <Text style={{ color: ink, fontSize: 14, fontWeight: "600" }}>{strings.npsThanks(score)}</Text>
        {text ? <Text style={{ color: quiet, fontSize: 13 }}>{text}</Text> : null}
        {!closed && onAnswer ? (
          <TouchableOpacity
            testID={`${testIDPrefix}-change`}
            accessibilityRole="button"
            accessibilityLabel={strings.ratingChange}
            disabled={!!pending}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            onPress={() => { setPick(score); setComment(text ?? ""); setError(""); setEditing(true); }}
          >
            <Text style={{ color: primaryColor, fontSize: 13, fontWeight: "600" }}>{strings.ratingChange}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }
  if (closed) return <Text testID={`${testIDPrefix}-closed`} style={{ color: quiet, fontSize: 13, marginTop: 8 }}>{strings.npsClosed}</Text>;

  const submit = async () => {
    if (pick === null || pending || !onAnswer) return;
    const next = { score: pick, comment: comment.trim() };
    setError("");
    setPending(next);
    setEditing(false);
    try {
      await onAnswer(block.requestId, next.score, next.comment);
    } catch (failure) {
      const code = failure instanceof GiovChatError ? failure.code : "network";
      if (npsFailure(code) === "retry") {
        setEditing(true);
        setError(code === "rate_limited" ? strings.ratingWait(failure instanceof GiovChatError ? failure.retryAfterSeconds ?? 30 : 30) : strings.ratingFailed);
      } else setLocked(true);
    } finally {
      setPending(null);
    }
  };

  return (
    <View testID={`${testIDPrefix}-form`} accessibilityLabel={strings.npsScale} style={{ marginTop: 8, gap: 8 }}>
      <View accessibilityRole="radiogroup" accessibilityLabel={strings.npsScale} style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {SCORES.map((n) => (
          <TouchableOpacity
            key={n}
            testID={`${testIDPrefix}-score-${n}`}
            accessibilityRole="radio"
            accessibilityLabel={strings.npsScore(n)}
            accessibilityState={{ checked: pick === n }}
            onPress={() => setPick(n)}
            style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", borderWidth: pick === n ? 2 : 1, borderColor: pick === n ? primaryColor : border }}
          >
            <Text style={{ color: ink, fontSize: 15, fontWeight: pick === n ? "700" : "400" }}>{n}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ color: quiet, fontSize: 12 }}>{strings.npsLow}</Text>
        <Text style={{ color: quiet, fontSize: 12 }}>{strings.npsHigh}</Text>
      </View>
      {pick !== null ? (
        <TextInput
          testID={`${testIDPrefix}-comment`}
          value={comment}
          onChangeText={setComment}
          maxLength={MAX_NPS_COMMENT}
          multiline
          placeholder={strings.ratingComment}
          placeholderTextColor={dark ? "#777" : "#999"}
          accessibilityLabel={strings.ratingComment}
          style={{ color: ink, borderWidth: 1, borderColor: border, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, minHeight: 56, maxHeight: 120 }}
        />
      ) : null}
      {error ? <Text accessibilityRole="alert" style={{ color: "#dc2626", fontSize: 13 }}>{error}</Text> : null}
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
        <TouchableOpacity
          testID={`${testIDPrefix}-send`}
          accessibilityRole="button"
          accessibilityLabel={strings.ratingSend}
          accessibilityState={{ disabled: pick === null || !!pending || !onAnswer }}
          disabled={pick === null || !!pending || !onAnswer}
          onPress={submit}
          style={{ backgroundColor: primaryColor, borderRadius: 8, paddingHorizontal: 18, paddingVertical: 9, opacity: pick === null || !onAnswer ? 0.4 : 1 }}
        >
          <Text style={{ color: textOn(primaryColor), fontSize: 14, fontWeight: "600" }}>{strings.ratingSend}</Text>
        </TouchableOpacity>
        {block.score !== undefined ? (
          <TouchableOpacity testID={`${testIDPrefix}-cancel`} accessibilityRole="button" accessibilityLabel={strings.ratingCancel} onPress={() => setEditing(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={{ color: quiet, fontSize: 14 }}>{strings.ratingCancel}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}
