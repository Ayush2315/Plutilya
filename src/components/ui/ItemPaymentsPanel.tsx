import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { changeItemPayment, sendItemPaymentQuery } from '../../services/supabaseSync';
import { useThemedStyles } from '../../context/ThemeContext';
import type { ItemPayment, ItemPaymentAction } from '../../db/itemPaymentsRepo';
import { formatINR, type AppTheme } from '../../theme/theme';
import { showNotice } from '../../utils/dialogs';
import { LedgerAction } from './LedgerUI';

export function ItemPaymentsPanel({ payments, onChange }: { payments: ItemPayment[]; onChange: () => Promise<void> }) {
  const styles = useThemedStyles(createStyles);
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState<{ payment: ItemPayment; reply: boolean } | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  async function change(id: number, action: ItemPaymentAction) {
    if (busy) return;
    setBusy(true);
    try {
      await changeItemPayment(id, action);
      await onChange();
    } catch (reason) {
      showNotice('Could not update the item', reason instanceof Error ? reason.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  function open(payment: ItemPayment, reply: boolean) {
    setText('');
    setError('');
    setPrompt({ payment, reply });
  }

  async function submit() {
    if (!prompt || !text.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await sendItemPaymentQuery(prompt.payment.id, text, prompt.reply);
      await onChange();
      setPrompt(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.heading}>Item payments</Text>
      {payments.map((payment) => {
        const {
          id, item_name, debtor_label, payer_label, your_role, approval_status, needs_response, settlement_status,
          can_confirm, offline_debtor, payer_online, cloud_id, query_text, query_reply,
        } = payment;
        const debtor = your_role === 'debtor';
        const self = Boolean(payment.self_paid);
        const pending = settlement_status === 'pending_confirmation';
        const paid = settlement_status === 'paid';
        const approved = approval_status === 'accepted';
        const canReply = your_role === 'payer' && query_text && !query_reply;
        const status = approval_status === 'declined' ? 'Declined'
          : !approved ? (needs_response ? 'Needs your review' : 'Awaiting approval')
          : paid ? 'Paid' : pending ? 'Awaiting payer confirmation' : 'Unpaid';
        const relation = self ? `${debtor_label} paid their share`
          : debtor ? `You owe ${payer_label}` : your_role === 'payer' ? `${debtor_label} owes you`
          : `${debtor_label} owes ${payer_label}`;
        return (
          <View key={id} style={styles.card}>
            <View style={styles.row}>
              <View style={styles.description}>
                <Text accessibilityRole="header" style={styles.name}>{item_name}</Text>
                <Text style={styles.body}>{relation}</Text>
              </View>
              <Text style={styles.amount}>{formatINR(payment.share_amount)}</Text>
            </View>
            <Text style={paid && approved ? styles.paid : styles.body}>{status}</Text>
            {!!query_text && (
              <View style={styles.query}>
                <Text style={styles.name}>Query from {debtor_label}</Text>
                <Text style={styles.body}>{query_text}</Text>
                {query_reply ? (
                  <>
                    <Text style={styles.name}>Reply from {payer_label}</Text>
                    <Text style={styles.body}>{query_reply}</Text>
                  </>
                ) : <Text style={styles.body}>Awaiting a reply</Text>}
              </View>
            )}
            <View style={styles.actions}>
              {approved && debtor && !paid && !pending && <LedgerAction disabled={busy} onPress={() => void change(id, 'claim')}>Mark item paid</LedgerAction>}
              {approved && !self && !!can_confirm && !paid && (pending || offline_debtor === 1) && (
                <LedgerAction disabled={busy} onPress={() => void change(id, 'confirm')}>{pending ? 'Confirm payment' : 'Record payment'}</LedgerAction>
              )}
              {approved && !!can_confirm && pending && <LedgerAction secondary disabled={busy} onPress={() => void change(id, 'decline')}>Decline payment</LedgerAction>}
              {debtor && !!cloud_id && !!payer_online && !query_text && (
                <LedgerAction secondary disabled={busy} onPress={() => open(payment, false)}>Raise query</LedgerAction>
              )}
              {!!canReply && <LedgerAction secondary disabled={busy} onPress={() => open(payment, true)}>Reply to query</LedgerAction>}
            </View>
          </View>
        );
      })}
      <Modal visible={prompt !== null} transparent animationType="fade" onRequestClose={() => { if (!busy) setPrompt(null); }}>
        <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.dialog} accessibilityViewIsModal role="dialog" aria-label={prompt?.reply ? 'Reply to query' : 'Raise query'}>
            <Text accessibilityRole="header" style={styles.heading}>{prompt?.reply ? 'Reply to query' : 'Raise a query'}</Text>
            {prompt && <Text style={styles.body}>{prompt.payment.item_name} · To {prompt.reply ? prompt.payment.debtor_label : prompt.payment.payer_label}</Text>}
            <TextInput accessibilityLabel="Query message" multiline maxLength={500} value={text} onChangeText={setText}
              placeholder={prompt?.reply ? 'Write your reply' : 'What looks wrong with this item or bill?'} style={styles.input} />
            {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
            <View style={styles.actions}>
              <LedgerAction secondary disabled={busy} onPress={() => setPrompt(null)}>Cancel</LedgerAction>
              <LedgerAction disabled={busy || !text.trim()} onPress={() => void submit()}>{busy ? 'Sending…' : prompt?.reply ? 'Send reply' : 'Send query'}</LedgerAction>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const createStyles = (theme: AppTheme) => StyleSheet.create({
  section: { gap: 8, marginTop: 16 },
  heading: { color: theme.textPrimary, fontWeight: '800', fontSize: 19 },
  card: { gap: 6, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  description: { flex: 1, gap: 3, minWidth: 0 },
  name: { color: theme.textPrimary, fontSize: 14, fontWeight: '700' },
  body: { color: theme.textSecondary, fontSize: 13 },
  amount: { color: theme.textPrimary, fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  paid: { color: theme.success, fontSize: 13, fontWeight: '700' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  query: { gap: 5, padding: 9, borderRadius: 8, backgroundColor: theme.field },
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 14, backgroundColor: theme.overlayBg },
  dialog: { width: '100%', maxWidth: 460, gap: 11, padding: 14, borderRadius: 13, backgroundColor: theme.surface },
  input: { minHeight: 100, textAlignVertical: 'top', padding: 10, borderRadius: 8, borderWidth: 1, borderColor: theme.border, color: theme.textPrimary, backgroundColor: theme.field, fontSize: 16 },
  error: { color: theme.danger, fontSize: 13 },
});
