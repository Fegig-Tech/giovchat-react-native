import React, { useEffect, useState } from "react";
import { Text, TextInput, TouchableOpacity, View } from "react-native";
import type { GiovFeedbackValue, GiovRatingBlock } from "../types";
import { useGiovChatStrings } from "../i18n";
import { GiovChatError } from "../errors";
import { MAX_FEEDBACK_REASON, MAX_RATING_COMMENT, nextFeedback, ratingFailure, ratingPhase } from "../rating";
import { textOn } from "../color";

/**
 * The conversation rating card (a `rating` block) and the thumbs under GiovBot answers. The card keeps
 * the visitor's pick on screen while the answer is on its way and takes it back, with a short message,
 * when it fails. Faces are emoji, so nothing native is needed (Expo Go included).
 */
const FACES = ["😞", "🙁", "😐", "🙂", "😄"];

export type RateFn = (requestId: string, score: number, comment: string) => Promise<void>;
export type VoteFn = (messageId: string, value: GiovFeedbackValue, reason?: string) => Promise<void>;

export interface RatingCardProps {
  block: GiovRatingBlock;
  primaryColor: string;
  dark: boolean;
  /** Without it the card is read-only (a hidden or unsupported feature). */
  onRate?: RateFn;
  /** Where the card was drawn; sets the test ids. */
  testIDPrefix?: string;
}

export function RatingCard({ block, primaryColor, dark, onRate, testIDPrefix = "giov-rating" }: RatingCardProps) {
  const strings = useGiovChatStrings();
  const [now, setNow] = useState(() => Date.now());
  const [pick, setPick] = useState(0);
  const [comment, setComment] = useState("");
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState<{ score: number; comment: string } | null>(null);
  const [error, setError] = useState("");
  const [lock, setLock] = useState<"" | "closed" | "replaced">("");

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
  const label = (score: number) => strings.ratingFace(score);

  if (lock === "replaced" || ratingPhase(block, now) === "hidden") return null;
  const closed = lock === "closed" || ratingPhase(block, now) === "closed";
  const score = pending?.score ?? block.score;
  const text = pending ? pending.comment : block.comment;

  if (score && !editing) {
    return (
      <View testID={`${testIDPrefix}-done`} accessibilityRole="summary" accessibilityLabel={`${strings.yourRating}: ${label(score)}`} style={{ marginTop: 8, gap: 6 }}>
        <Text style={{ color: ink, fontSize: 14, fontWeight: "600" }}>
          <Text accessibilityElementsHidden importantForAccessibility="no-hide-descendants">{FACES[score - 1]} </Text>
          {strings.ratingThanks} · {label(score)}
        </Text>
        {text ? <Text style={{ color: quiet, fontSize: 13 }}>{text}</Text> : null}
        {!closed && onRate ? (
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
  if (closed) return <Text testID={`${testIDPrefix}-closed`} style={{ color: quiet, fontSize: 13, marginTop: 8 }}>{strings.ratingClosed}</Text>;

  const submit = async () => {
    if (!pick || pending || !onRate) return;
    const next = { score: pick, comment: comment.trim() };
    setError("");
    setPending(next);
    setEditing(false);
    try {
      await onRate(block.requestId, next.score, next.comment);
    } catch (failure) {
      const code = failure instanceof GiovChatError ? failure.code : "network";
      const kind = ratingFailure(code);
      if (kind === "retry") {
        setEditing(true);
        setError(code === "too_many_changes" ? strings.ratingTooMany
          : code === "rate_limited" ? strings.ratingWait(failure instanceof GiovChatError ? failure.retryAfterSeconds ?? 30 : 30)
          : strings.ratingFailed);
      } else setLock(kind);
    } finally {
      setPending(null);
    }
  };

  return (
    <View testID={`${testIDPrefix}-form`} accessibilityLabel={strings.rateTitle} style={{ marginTop: 8, gap: 8 }}>
      <View accessibilityRole="radiogroup" accessibilityLabel={strings.yourRating} style={{ flexDirection: "row", gap: 6 }}>
        {FACES.map((face, index) => {
          const n = index + 1;
          return (
            <TouchableOpacity
              key={n}
              testID={`${testIDPrefix}-face-${n}`}
              accessibilityRole="radio"
              accessibilityLabel={label(n)}
              accessibilityState={{ checked: pick === n }}
              onPress={() => setPick(n)}
              style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", borderWidth: pick === n ? 2 : 1, borderColor: pick === n ? primaryColor : border }}
            >
              <Text style={{ fontSize: 22 }}>{face}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      <TextInput
        testID={`${testIDPrefix}-comment`}
        value={comment}
        onChangeText={setComment}
        maxLength={MAX_RATING_COMMENT}
        multiline
        placeholder={strings.ratingComment}
        placeholderTextColor={dark ? "#777" : "#999"}
        accessibilityLabel={strings.ratingComment}
        style={{ color: ink, borderWidth: 1, borderColor: border, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14, minHeight: 56, maxHeight: 120 }}
      />
      {error ? <Text accessibilityRole="alert" style={{ color: "#dc2626", fontSize: 13 }}>{error}</Text> : null}
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
        <TouchableOpacity
          testID={`${testIDPrefix}-send`}
          accessibilityRole="button"
          accessibilityLabel={strings.ratingSend}
          accessibilityState={{ disabled: !pick || !!pending || !onRate }}
          disabled={!pick || !!pending || !onRate}
          onPress={submit}
          style={{ backgroundColor: primaryColor, borderRadius: 8, paddingHorizontal: 18, paddingVertical: 9, opacity: !pick || !onRate ? 0.4 : 1 }}
        >
          <Text style={{ color: textOn(primaryColor), fontSize: 14, fontWeight: "600" }}>{strings.ratingSend}</Text>
        </TouchableOpacity>
        {block.score ? (
          <TouchableOpacity testID={`${testIDPrefix}-cancel`} accessibilityRole="button" accessibilityLabel={strings.ratingCancel} onPress={() => setEditing(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={{ color: quiet, fontSize: 14 }}>{strings.ratingCancel}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

/** Thumbs under a GiovBot answer: one vote, changeable; a thumbs-down offers an optional reason. */
export function AnswerFeedback({ messageId, value, dark, primaryColor, onVote }: {
  messageId: string; value?: "up" | "down"; dark: boolean; primaryColor: string; onVote: VoteFn;
}) {
  const strings = useGiovChatStrings();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [failed, setFailed] = useState(false);
  const quiet = dark ? "#aaa" : "#555";
  const tap = async (tapped: "up" | "down") => {
    const next = nextFeedback(value, tapped);
    setFailed(false);
    setReason("");
    setAsking(next === "down");
    try { await onVote(messageId, next); } catch { setAsking(false); setFailed(true); }
  };
  const sendReason = async () => {
    setAsking(false);
    if (reason.trim()) await onVote(messageId, "down", reason.trim()).catch(() => setFailed(true));
  };
  return (
    <View testID={`giov-feedback-${messageId}`} accessibilityRole="toolbar" accessibilityLabel={strings.answerGroup} style={{ marginTop: 2, marginLeft: 52 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        {(["up", "down"] as const).map((kind) => (
          <TouchableOpacity
            key={kind}
            testID={`giov-feedback-${kind}`}
            accessibilityRole="button"
            accessibilityLabel={kind === "up" ? strings.answerGood : strings.answerBad}
            accessibilityState={{ selected: value === kind }}
            onPress={() => tap(kind)}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: value === kind ? primaryColor : "transparent", opacity: value && value !== kind ? 0.4 : 1 }}
          >
            <Text style={{ fontSize: 16 }}>{kind === "up" ? "👍" : "👎"}</Text>
          </TouchableOpacity>
        ))}
        {failed ? <Text accessibilityRole="alert" style={{ color: "#dc2626", fontSize: 12 }}>{strings.answerFailed}</Text> : null}
      </View>
      {asking ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}>
          <TextInput
            testID="giov-feedback-reason"
            value={reason}
            onChangeText={setReason}
            maxLength={MAX_FEEDBACK_REASON}
            placeholder={strings.answerReason}
            placeholderTextColor={dark ? "#777" : "#999"}
            accessibilityLabel={strings.answerReason}
            style={{ flex: 1, color: dark ? "#f0f0f0" : "#111", borderWidth: 1, borderColor: dark ? "#3a3a3a" : "#d4d4d4", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, fontSize: 13 }}
          />
          <TouchableOpacity testID="giov-feedback-send" accessibilityRole="button" accessibilityLabel={strings.ratingSend} onPress={sendReason} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={{ color: primaryColor, fontSize: 13, fontWeight: "600" }}>{strings.ratingSend}</Text>
          </TouchableOpacity>
          <TouchableOpacity testID="giov-feedback-skip" accessibilityRole="button" accessibilityLabel={strings.answerSkip} onPress={() => setAsking(false)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Text style={{ color: quiet, fontSize: 13 }}>{strings.answerSkip}</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
}
