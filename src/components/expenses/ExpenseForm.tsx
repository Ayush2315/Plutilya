import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useRouter } from 'expo-router';
import { Calculator, Camera, Check, ChevronDown, Image as ImageIcon, Minus, Plus, ReceiptText, ScanLine, X } from 'lucide-react-native';
import { CATEGORIES, CATEGORY_MAP, POPULAR_APPS } from '../../constants/categories';
import { searchItemSuggestions, type ItemSuggestion } from '../../constants/itemCatalog';
import { getApprovedFriendNames, getAllGroupsWithMembers, type GroupWithMembers } from '../../db/groupsRepo';
import { getDistinctPastItems, saveExpenseWithItems, type ItemInput, type ReceiptSplitLine } from '../../db/itemsRepo';
import type { ExpenseDraft, ExpenseEditSeed } from '../../db/expenseEditRepo';
import { getLedgerSetting } from '../../db/settingsRepo';
import { LedgerAction, LedgerTabs, WorkspaceIcon, WorkspaceTitle, WORKSPACE_BREAKPOINT, WORKSPACE_WIDTH } from '../../components/ui/LedgerUI';
import { useAuth } from '../../context/AuthContext';
import { ExpenseAmountContext } from '../../context/ExpenseAmountContext';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { useViceFeedback } from '../../context/ViceFeedbackContext';
import { recordAppCheckinAndEvaluate } from '../../services/achievementsEngine';
import type { ParsedBillResult } from '../../services/billOcr';
import { calculateItemizedSplitDetailed, allocateShareToItems, allocateReceiptPayments, type SplitAssignments, type SplitParticipant } from '../../services/splitEngine';
import { formatINR, type AppTheme } from '../../theme/theme';
import type { ExpenseSource, Friend } from '../../types/models';

type Contact = Pick<Friend, 'id' | 'name'>;
type ReceiptItem = ItemInput & { id: number };
type Payer = 'you' | 'unpaid' | number;
const splitModes = [{ value: 'personal', label: 'Just me' }, { value: 'shared', label: 'Split' }] as const;
const splitMethods = [{ value: 'equal', label: 'Equally' }, { value: 'items', label: 'By item' }] as const;

function parseAmount(input: string): number | null {
  const value = input.trim();
  if (!/^(?:\d{1,10}(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  const number = Number(value);
  return number > 0 ? number : null;
}

export default function ExpenseForm({ edit }: {
  edit?: { seed: ExpenseEditSeed; onSave: (draft: ExpenseDraft, financial: boolean) => Promise<void> };
}) {
  const router = useRouter();
  const seed = edit?.seed;
  const locked = seed?.locked ?? false;
  const { width } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= WORKSPACE_BREAKPOINT;
  const { user } = useAuth();
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { celebrateSecrets } = useViceFeedback();
  const nextId = useRef(seed?.items.reduce((last, item) => Math.max(last, item.id), 0) ?? 0);
  const saveLock = useRef(false);
  const { amount, setAmount, itemPrice, setItemPrice, details, setDetails, itemTransfer, openCalculator } = useContext(ExpenseAmountContext);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrolledTransfer = useRef(0);
  const [detailsOffset, setDetailsOffset] = useState(0);
  const [itemOffset, setItemOffset] = useState<number | null>(null);
  const [description, setDescription] = useState(seed?.expense.merchant ?? '');
  const [category, setCategory] = useState(seed?.expense.category ?? 'miscellaneous');
  const [payer, setPayer] = useState<Payer>(seed?.expense.payment_state === 'unpaid' ? 'unpaid' : seed?.expense.paid_by_friend_id ?? 'you');
  const [mode, setMode] = useState<'personal' | 'shared'>(seed?.shared ? 'shared' : 'personal');
  const [method, setMethod] = useState<'equal' | 'items'>(seed?.shared && seed.items.length ? 'items' : 'equal');
  const [includeMe, setIncludeMe] = useState(seed?.includeMe ?? true);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [groups, setGroups] = useState<GroupWithMembers[]>([]);
  const [selected, setSelected] = useState<number[]>(seed?.selected ?? []);
  const [picker, setPicker] = useState<'payer' | 'participants' | 'itemPayer' | null>(null);
  const [payerItemId, setPayerItemId] = useState<number | null>(null);
  const [itemPayers, setItemPayers] = useState<Partial<Record<number, 'you' | number>>>(seed?.itemPayers ?? {});
  const [query, setQuery] = useState('');
  const [scanOpen, setScanOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [source, setSource] = useState<ExpenseSource>(seed?.expense.source ?? 'manual');
  const [items, setItems] = useState<ReceiptItem[]>(seed?.items ?? []);
  const [itemEdit, setItemEdit] = useState<{ id: number; name: string; price: string } | null>(null);
  const [itemName, setItemName] = useState('');
  const [pastItems, setPastItems] = useState<ItemSuggestion[]>([]);
  const [assignments, setAssignments] = useState<SplitAssignments>(seed?.assignments ?? {});
  const [notes, setNotes] = useState(seed?.expense.notes ?? '');
  const [appName, setAppName] = useState(seed?.expense.app_name ?? '');
  const [separate, setSeparate] = useState(Boolean(seed?.expense.is_immutable));

  const subtotal = items.reduce((sum, item) => sum + Math.round(item.unit_price * item.quantity * 100), 0) / 100;
  const amountText = amount ?? (items.length > 0 ? subtotal.toFixed(2) : '');
  const total = parseAmount(amountText);
  const financialState = JSON.stringify({
    total, payer, mode, method, includeMe, selected: [...selected].sort((a, b) => a - b),
    assignments, separate, itemPayers, items: items.map(({ id, item_name, unit_price, quantity }) => [id, item_name, unit_price, quantity]),
  });
  const [initialFinancialState] = useState(financialState);
  const payingFriend = typeof payer === 'number' ? contacts.find((friend) => friend.id === payer) : undefined;
  const payerLabel = payer === 'you' ? 'You' : payer === 'unpaid' ? 'Unpaid' : payingFriend?.name ?? 'Friend';
  const contactsById = useMemo(() => new Map(contacts.map((contact) => [contact.id, contact])), [contacts]);
  const hasOtherPayer = typeof payer === 'number' || items.some((item) => typeof itemPayers[item.id] === 'number');
  const minimumPeople = items.length > 0 && hasOtherPayer ? 1 : 2;
  const creatorName = user?.display_name || user?.username || 'You';
  function payerFor(itemId: number): SplitParticipant {
    const id = itemPayers[itemId] ?? payer;
    return typeof id === 'number'
      ? { id, name: contactsById.get(id)?.name ?? 'Friend' }
      : { id: 'ME', name: creatorName };
  }

  useEffect(() => {
    if (!details || itemOffset === null || itemTransfer === 0 || scrolledTransfer.current === itemTransfer) return;
    const frame = requestAnimationFrame(() => {
      scroll.current?.scrollTo({ y: Math.max(0, detailsOffset + itemOffset - 12), animated: true });
      scrolledTransfer.current = itemTransfer;
    });
    return () => cancelAnimationFrame(frame);
  }, [details, detailsOffset, itemOffset, itemTransfer]);

  useEffect(() => {
    if (!details) return;
    let active = true;
    void getDistinctPastItems().then((rows) => { if (active) setPastItems(rows); }).catch(() => {});
    return () => { active = false; };
  }, [details]);

  useFocusEffect(useCallback(() => {
    let active = true;
    void getApprovedFriendNames().then((rows) => { if (active) setContacts(rows); }).catch(() => {});
    return () => { active = false; };
  }, []));

  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const participants = useMemo<SplitParticipant[]>(() => {
    const friends = contacts.filter(({ id }) => selectedIds.has(id) || payer === id);
    return [...(includeMe ? [{ id: 'ME' as const, name: 'You' }] : []), ...friends];
  }, [contacts, includeMe, payer, selectedIds]);
  const results = useMemo(() => calculateItemizedSplitDetailed({
    expenseTotal: total ?? 0, items: method === 'items' ? items : [], participants, assignments,
  }), [assignments, items, method, participants, total]);
  const ownShare = results.results.find((result) => result.participantId === 'ME')?.finalTotal ?? 0;
  const itemShares = useMemo(() => new Map(mode === 'shared' && method === 'items'
    ? results.results.map((person) => [
        person.participantId,
        new Map(allocateShareToItems(person, 0).map((line) => [line.itemId, line.amount])),
      ] as const)
    : []), [method, mode, results]);
  const suggestions = useMemo(() => itemName.trim() ? searchItemSuggestions(itemName, pastItems).slice(0, 4) : [], [itemName, pastItems]);

  function reset() {
    setAmount(null);
    setDescription('');
    setCategory('miscellaneous');
    setPayer('you');
    setItemPayers({});
    setPayerItemId(null);
    setMode('personal');
    setMethod('equal');
    setIncludeMe(true);
    setSelected([]);
    setItems([]);
    setItemName('');
    setItemPrice('');
    setAssignments({});
    setAppName('');
    setNotes('');
    setSeparate(false);
    setDetails(false);
    setScanOpen(false);
    setSource('manual');
    setError('');
  }

  function changePayer(value: Payer) {
    if (picker === 'itemPayer' && payerItemId !== null && value !== 'unpaid') {
      setItemPayers((current) => ({ ...current, [payerItemId]: value }));
      if (typeof value === 'number') setMode('shared');
      setPicker(null);
      setError('');
      return;
    }
    setPayer(value);
    setPicker(null);
    setError('');
    if (typeof value === 'number') setMode('shared');
  }

  function openParticipants() {
    setQuery('');
    setPicker('participants');
    void getAllGroupsWithMembers().then(setGroups).catch(() => {});
  }

  function changeMethod(value: typeof method) {
    setMethod(value);
    setError('');
    if (value === 'items') setDetails(true);
  }

  function applyBill(bill: ParsedBillResult) {
    const billsCategory = bill.category.toLowerCase();
    setDescription(bill.merchant);
    setCategory(CATEGORY_MAP[billsCategory] ? billsCategory : 'miscellaneous');
    setAppName(bill.app_name ?? '');
    setItems(bill.items.map((item) => ({ ...item, id: ++nextId.current })));
    setItemPayers({});
    setAmount(bill.total_amount.toFixed(2));
    setAssignments({});
    setSource('ocr');
    setError('');
    setDetails(true);
  }

  async function scan(kind: 'camera' | 'photos') {
    if (scanning) return;
    setScanning(true);
    setError('');
    try {
      if (Platform.OS !== 'web') {
        const permission = kind === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) throw new Error(kind === 'camera' ? 'Allow camera access to scan a receipt.' : 'Allow photo access to upload a receipt.');
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], base64: true, quality: 0.7 };
      const result = await (kind === 'camera' ? ImagePicker.launchCameraAsync(options) : ImagePicker.launchImageLibraryAsync(options));
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset?.base64) throw new Error('Could not read this image. Try another photo.');
      const key = await getLedgerSetting('gemini_api_key');
      if (!key) throw new Error('Add a Google AI Studio key in Settings to scan a receipt, or try the sample receipt.');
      const { extractBillFromImage } = await import('../../services/billOcr');
      applyBill(await extractBillFromImage(asset.base64, asset.mimeType ?? 'image/jpeg', key));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not scan the receipt.');
    } finally {
      setScanning(false);
    }
  }

  async function loadSampleReceipt() {
    setScanning(true);
    try {
      const { getDemoZeptoBill } = await import('../../services/billOcr');
      applyBill(getDemoZeptoBill());
    } catch {
      setError('Could not load the sample receipt. Please try again.');
    } finally {
      setScanning(false);
    }
  }

  function addItem(name = itemName.trim(), price = parseAmount(itemPrice)) {
    if (!name || price === null) { setError('Enter an item name and a positive price.'); return; }
    const duplicate = items.find((item) => item.item_name.toLowerCase() === name.toLowerCase() && item.unit_price === price && !itemPayers[item.id]);
    if (duplicate) setItems((rows) => rows.map((item) => item.id === duplicate.id ? { ...item, quantity: item.quantity + 1 } : item));
    else {
      const item = { id: ++nextId.current, item_name: name, unit_price: price, quantity: 1 };
      setItems((rows) => [...rows, item]);
    }
    setAmount(null);
    setItemName('');
    setItemPrice('');
    setError('');
  }

  function quantity(itemId: number, delta: number) {
    setAmount(null);
    setItems((rows) => rows.map((item) => item.id === itemId ? { ...item, quantity: item.quantity + delta } : item).filter((item) => item.quantity > 0));
  }

  function applyItemEdit() {
    if (!itemEdit) return;
    const name = itemEdit.name.trim();
    const price = parseAmount(itemEdit.price);
    if (!name || price === null) { setError('Enter an item name and a positive price.'); return; }
    setItems((rows) => rows.map((item) => item.id === itemEdit.id ? { ...item, item_name: name, unit_price: price } : item));
    if (items.some((item) => item.id === itemEdit.id && item.unit_price !== price)) setAmount(null);
    setItemEdit(null);
    setError('');
  }

  function setWeight(itemId: number, id: SplitParticipant['id'], delta: number) {
    const key = String(id);
    setAssignments((current) => ({ ...current, [itemId]: { ...current[itemId], [key]: Math.max(0, (current[itemId]?.[key] ?? 0) + delta) } }));
  }

  async function save() {
    if (saveLock.current || scanning) return;
    if (!description.trim()) { setError('Enter a description for this expense.'); return; }
    if (itemEdit) { setError('Apply or cancel the item changes first.'); return; }
    const financial = !edit || (!locked && initialFinancialState !== financialState);
    if (financial && total === null) { setError('Enter a positive amount with up to two decimal places.'); return; }
    const shared = mode === 'shared';
    if (financial && shared && payer === 'unpaid') { setError('Select who paid before splitting the bill.'); return; }
    if (financial && shared && (participants.length < minimumPeople || !results.isBalanced || (method === 'items' && items.length === 0))) {
      setError(participants.length < minimumPeople ? `Choose at least ${minimumPeople} ${minimumPeople === 1 ? 'person' : 'people'} for the split.` : 'Add items and assign each one to at least one person.');
      return;
    }
    if (financial && ((typeof payer === 'number' && !payingFriend) || (hasOtherPayer && !shared))) { setError('Select the payers and choose Split to track these item payments.'); return; }

    saveLock.current = true;
    setSaving(true);
    setError('');
    try {
      const itemized = shared && items.length > 0;
      const lines: ReceiptSplitLine[] | undefined = shared && !itemized ? results.results.flatMap((result) => {
        const target = typeof payer === 'number' ? result.participantId === 'ME' ? payer : null : result.participantId;
        if (typeof target !== 'number' || result.finalTotal <= 0) return [];
        return allocateShareToItems(result, 0).filter((line) => line.amount > 0).map((line) => ({
          item_index: 0,
          friend_id: target, share_quantity: line.shareQty, share_amount: line.amount,
          direction: typeof payer === 'number' ? 'i_owe' : 'owed_to_me',
        }));
      }) : undefined;
      const payments = itemized ? allocateReceiptPayments(items, results.results.map((person) =>
        person.participantId === 'ME' ? { ...person, name: creatorName } : person), payerFor, method === 'equal') : undefined;
      const input = {
        amount: total ?? seed?.expense.amount ?? 0, merchant: description.trim(), category, app_name: appName.trim() || null,
        notes: notes.trim() || null, source, paid_by_friend_id: typeof payer === 'number' ? payer : null,
        payment_state: payer === 'unpaid' ? 'unpaid' as const : 'paid' as const, is_immutable: separate,
        created_by_user_id: user?.id ?? null, personal_share: shared ? ownShare : null,
      };
      const receiptItems = items.map(({ id: itemId, item_name, unit_price, quantity: count }) => ({
        item_name, unit_price, quantity: count, payer_label: itemized ? payerFor(itemId).name : undefined,
      }));
      if (edit) {
        await edit.onSave({ details: input, items: receiptItems, splitLines: lines, itemPayments: payments }, financial);
        return;
      }
      const id = await saveExpenseWithItems(input, receiptItems, lines, payments);
      reset();
      router.push(`/expense/${id}`);
      void recordAppCheckinAndEvaluate({ justLoggedExpenseAt: new Date() }).then((unlocked) => {
        if (unlocked.length) celebrateSecrets(unlocked);
      }).catch(() => {});
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save this expense.');
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  const searchResults = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term ? contacts.filter((friend) => friend.name.toLowerCase().includes(term)) : contacts;
  }, [contacts, query]);

  function renderContact(contact: Contact) {
    const choosingPayer = picker === 'payer' || picker === 'itemPayer';
    const currentPayer = picker === 'itemPayer' && payerItemId !== null ? (itemPayers[payerItemId] ?? payer) : payer;
    const chosen = choosingPayer ? contact.id === currentPayer : contact.id === payer || selectedIds.has(contact.id);
    return (
      <Pressable style={styles.pickerRow} accessibilityRole={choosingPayer ? 'button' : 'checkbox'}
        accessibilityState={choosingPayer ? { selected: chosen } : { checked: chosen, disabled: contact.id === payer }}
        disabled={picker === 'participants' && contact.id === payer}
        onPress={() => choosingPayer ? changePayer(contact.id) : setSelected((ids) => chosen ? ids.filter((id) => id !== contact.id) : [...ids, contact.id])}>
        <Text style={styles.name}>{contact.name}</Text>
        {contact.id === payer && picker === 'participants' ? <Text style={styles.body}>Payer</Text> : null}
        {chosen && <Check size={18} color={theme.success} />}
      </Pressable>
    );
  }

  const saveControls = (
    <>
      {!!error && <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>}
      <LedgerAction disabled={saving || scanning} onPress={() => void save()}>
        {saving ? 'Saving…' : edit ? 'Save changes' : mode === 'shared' ? 'Save split' : 'Save expense'}
      </LedgerAction>
    </>
  );

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.workspace, desktop && styles.wideWorkspace]}>
        <ScrollView ref={scroll} style={styles.scroller} contentContainerStyle={desktop ? styles.widePage : styles.page}
          keyboardShouldPersistTaps="handled">
          <View style={styles.form}>
            {desktop && <WorkspaceTitle title={edit ? 'Edit expense' : 'New expense'} />}
            {edit && (locked || seed?.shared) && <Text style={styles.body}>
              {locked ? 'You can edit the description, category, app, and notes. The existing split is protected.' : 'Changing amounts, items, or payers sends the revised split for approval.'}
            </Text>}
            <View style={styles.amountPanel}>
              <View style={styles.line}>
                <Text style={styles.label}>Amount</Text>
                {!locked && <Pressable accessibilityRole="button" accessibilityLabel="Calculate bill total" style={styles.step} onPress={() => openCalculator('bill')}>
                  <Calculator size={18} color={theme.textPrimary} />
                </Pressable>}
              </View>
              <View style={styles.amountRow}>
                <Text style={styles.currency}>₹</Text>
                <TextInput accessibilityLabel="Amount" editable={!locked} value={amountText} placeholder="0.00" placeholderTextColor={theme.textMuted}
                  keyboardType="decimal-pad" onChangeText={setAmount} maxLength={13} style={styles.amount} />
              </View>
              {!locked && items.length > 0 && (
                <View style={styles.line}>
                  <Text style={styles.body}>{amount === null ? 'Total from receipt items' : 'Custom bill total'}</Text>
                  {amount !== null && <Pressable accessibilityRole="button" style={styles.resetAmount} onPress={() => setAmount(null)}>
                    <Text style={styles.name}>Use items subtotal</Text>
                  </Pressable>}
                </View>
              )}
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>Description</Text>
              <TextInput accessibilityLabel="Description" value={description} onChangeText={setDescription} maxLength={120}
                placeholder="e.g. Lunch with friends" placeholderTextColor={theme.textMuted} style={styles.input} />
            </View>

            {!locked && (
              <>
                <Pressable accessibilityRole="button" accessibilityLabel={`Paid by ${payerLabel}`} style={styles.choice} onPress={() => { setQuery(''); setPicker('payer'); }}>
                  <Text style={styles.label}>Paid by</Text><View style={styles.inline}><Text style={styles.name}>{payerLabel}</Text><ChevronDown size={18} color={theme.textSecondary} /></View>
                </Pressable>
                <LedgerTabs options={splitModes} selected={mode} onSelect={(value) => { setMode(value); if (value === 'personal' && typeof payer === 'number') setPayer('you'); setError(''); }} />

                {mode === 'shared' && (
                  <View style={styles.panel}>
                    <LedgerTabs options={splitMethods} selected={method} onSelect={changeMethod} />
                    <Pressable accessibilityRole="button" accessibilityLabel="Choose people" style={styles.choice} onPress={openParticipants}>
                      <View style={styles.flex}>
                        <Text style={styles.name}>Choose people</Text>
                        <Text style={styles.body} numberOfLines={2}>{participants.map((person) => person.name).join(', ') || 'Select participants'}</Text>
                      </View>
                      <Plus size={18} color={theme.textPrimary} />
                    </Pressable>
                    <View style={styles.preview} accessibilityLiveRegion="polite">
                      <View style={styles.flex}>
                        <Text style={styles.label}>Your share</Text>
                        <Text style={styles.body}>{participants.length} {participants.length === 1 ? 'person' : 'people'}{total !== null ? ` · ${formatINR(total)} total` : ''}</Text>
                      </View>
                      <Text style={styles.previewAmount}>{total !== null && participants.length >= minimumPeople ? formatINR(ownShare) : '—'}</Text>
                    </View>
                    {total !== null && participants.length >= minimumPeople && results.results.map((person) => (
                      <View key={person.participantId} style={styles.line}>
                        <Text style={styles.body}>{person.name}</Text><Text style={styles.name}>{formatINR(person.finalTotal)}</Text>
                      </View>
                    ))}
                    {method === 'items' && !results.isBalanced && <Text style={styles.body}>Assign each item below to finish the split.</Text>}
                  </View>
                )}

                <Pressable accessibilityRole="button" accessibilityState={{ expanded: scanOpen }} style={styles.choice} onPress={() => setScanOpen((open) => !open)}>
                  <View style={styles.inline}><ScanLine size={18} color={theme.textSecondary} /><Text style={styles.name}>Scan receipt</Text></View>
                  <ChevronDown size={18} color={theme.textSecondary} />
                </Pressable>
                {scanOpen && (
                  <View style={styles.panel}>
                    <View style={styles.inline}>
                      <LedgerAction secondary disabled={scanning} onPress={() => void scan('photos')} icon={<ImageIcon size={17} color={theme.textPrimary} />}>Photos</LedgerAction>
                      <LedgerAction secondary disabled={scanning} onPress={() => void scan('camera')} icon={<Camera size={17} color={theme.textPrimary} />}>Camera</LedgerAction>
                    </View>
                    {scanning ? <ActivityIndicator color={theme.primary} /> : <LedgerAction secondary onPress={() => void loadSampleReceipt()}>Try a sample receipt</LedgerAction>}
                  </View>
                )}
              </>
            )}

            <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }} style={styles.choice}
              onPress={() => {
                if (details) {
                  setDetails(false);
                  setItemOffset(null);
                } else setDetails(true);
              }}>
              <View style={styles.flex}><Text style={styles.name}>Expense details</Text><Text style={styles.body}>{CATEGORY_MAP[category]?.label} · {items.length ? `${items.length} receipt items` : 'Category, items, and notes'}</Text></View>
              <ChevronDown size={18} color={theme.textSecondary} />
            </Pressable>
            {details && (
              <View style={styles.panel} onLayout={({ nativeEvent }) => setDetailsOffset(nativeEvent.layout.y)}>
                <Text style={styles.label}>Category</Text>
                <View style={styles.wrap}>
                  {CATEGORIES.map(({ key, label }) => <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: key === category }}
                    style={[styles.chip, key === category && styles.selectedChip]} onPress={() => setCategory(key)}><Text style={styles.name}>{label}</Text></Pressable>)}
                </View>
                {!locked && (
                  <>
                    <View style={styles.field} onLayout={({ nativeEvent }) => setItemOffset(nativeEvent.layout.y)}>
                      <View style={styles.line}>
                        <Text style={styles.label}>Receipt items</Text>
                        <Pressable accessibilityRole="button" accessibilityLabel="Calculate item price" style={styles.step} onPress={() => openCalculator('item')}>
                          <Calculator size={18} color={theme.textPrimary} />
                        </Pressable>
                      </View>
                      <View style={styles.inline}>
                        <TextInput accessibilityLabel="Item name" placeholder="Item name" maxLength={160} value={itemName} onChangeText={setItemName} placeholderTextColor={theme.textMuted} style={[styles.input, styles.flex, styles.itemNameInput]} />
                        <TextInput accessibilityLabel="Item price" placeholder="₹" value={itemPrice} onChangeText={setItemPrice} maxLength={13} placeholderTextColor={theme.textMuted} keyboardType="decimal-pad" style={[styles.input, styles.itemPrice]} />
                        <Pressable accessibilityRole="button" accessibilityLabel="Add item" style={styles.step} onPress={() => addItem()}><Plus size={19} color={theme.textPrimary} /></Pressable>
                      </View>
                    </View>
                    {suggestions.map((suggestion) => <Pressable key={suggestion.name} style={styles.line} onPress={() => addItem(suggestion.name, suggestion.defaultPrice)}>
                      <Text style={styles.name}>{suggestion.name}</Text><Text style={styles.body}>{formatINR(suggestion.defaultPrice)}</Text>
                    </Pressable>)}
                    {items.map((item) => (
                      <View key={item.id} style={styles.receiptItem}>
                        <View style={styles.line}>
                          <View style={styles.flex}><Text style={styles.name}>{item.item_name}</Text><Text style={styles.body}>{formatINR(item.unit_price)} each · {formatINR(item.unit_price * item.quantity)} total</Text></View>
                          <Pressable style={styles.step} accessibilityRole="button" accessibilityLabel={`Remove one ${item.item_name}`} onPress={() => quantity(item.id, -1)}><Minus size={16} color={theme.textPrimary} /></Pressable>
                          <Text style={styles.name}>{item.quantity}</Text>
                          <Pressable style={styles.step} accessibilityRole="button" accessibilityLabel={`Add one ${item.item_name}`} onPress={() => quantity(item.id, 1)}><Plus size={16} color={theme.textPrimary} /></Pressable>
                        </View>
                        {edit && (
                          itemEdit?.id === item.id ? (
                            <View style={styles.panel}>
                              <TextInput accessibilityLabel="Edit item name" style={styles.input} maxLength={160}
                                value={itemEdit.name} onChangeText={(name) => setItemEdit({ ...itemEdit, name })} />
                              <TextInput accessibilityLabel="Edit item price" style={styles.input} keyboardType="decimal-pad" maxLength={13}
                                value={itemEdit.price} onChangeText={(price) => setItemEdit({ ...itemEdit, price })} />
                              <View style={styles.wrap}>
                                <LedgerAction onPress={applyItemEdit}>Apply item edit</LedgerAction>
                                <LedgerAction secondary onPress={() => { setItemEdit(null); setError(''); }}>Cancel item edit</LedgerAction>
                                <LedgerAction secondary onPress={() => { quantity(item.id, -item.quantity); setItemEdit(null); setError(''); }}>Remove item</LedgerAction>
                              </View>
                            </View>
                          ) : (
                            <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${item.item_name}`}
                              style={styles.choice} onPress={() => setItemEdit({ id: item.id, name: item.item_name, price: item.unit_price.toFixed(2) })}>
                              <Text style={styles.name}>Edit item</Text>
                            </Pressable>
                          )
                        )}
                        <Pressable accessibilityRole="button" accessibilityLabel={`Choose who paid for ${item.item_name}`}
                          style={styles.choice} onPress={() => { setPayerItemId(item.id); setQuery(''); setPicker('itemPayer'); }}>
                          <Text style={styles.label}>Paid by</Text>
                          <View style={styles.inline}>
                            <Text style={styles.name}>{(itemPayers[item.id] ?? payer) === 'unpaid' ? 'Unpaid' : payerFor(item.id).id === 'ME' ? 'You' : payerFor(item.id).name}</Text>
                            <ChevronDown size={15} color={theme.textSecondary} />
                          </View>
                        </Pressable>
                        {mode === 'shared' && method === 'items' && participants.length > 0 && (
                          <>
                            <LedgerAction secondary onPress={() => setAssignments((current) => ({ ...current, [item.id]: Object.fromEntries(participants.map(({ id }) => [id, 1])) }))}>Split item equally</LedgerAction>
                            {participants.map((person) => (
                              <View key={person.id} style={styles.line}>
                                    <View style={styles.flex}>
                                      <Text style={styles.name}>{person.name}</Text>
                                      <Text style={styles.body}>{formatINR(itemShares.get(person.id)?.get(item.id) ?? 0)} for this item</Text>
                                    </View>
                                <Pressable accessibilityRole="button" accessibilityLabel={`Remove share of ${item.item_name} for ${person.name}`} style={styles.step} onPress={() => setWeight(item.id, person.id, -1)}><Minus size={16} color={theme.textPrimary} /></Pressable>
                                <Text style={styles.name}>{assignments[item.id]?.[String(person.id)] ?? 0}</Text>
                                <Pressable accessibilityRole="button" accessibilityLabel={`Add share of ${item.item_name} for ${person.name}`} style={styles.step} onPress={() => setWeight(item.id, person.id, 1)}><Plus size={16} color={theme.textPrimary} /></Pressable>
                              </View>
                            ))}
                          </>
                        )}
                      </View>
                    ))}
                    {items.length > 0 && (
                      <>
                        <Text style={styles.body}>Items subtotal {formatINR(subtotal)}. Edit the bill total after adding items to account for tax or discounts.</Text>
                        {!(mode === 'shared' && method === 'items') && (
                          <LedgerAction secondary onPress={() => {
                            setMode('shared');
                            changeMethod('items');
                            if (participants.length < minimumPeople) openParticipants();
                          }}>Assign items to people</LedgerAction>
                        )}
                        {mode === 'shared' && method === 'items' && participants.length < minimumPeople && (
                          <LedgerAction secondary onPress={openParticipants}>Choose people for this split</LedgerAction>
                        )}
                      </>
                    )}
                  </>
                )}

                <Text style={styles.label}>App used (optional)</Text>
                <TextInput accessibilityLabel="App used" placeholder={POPULAR_APPS[0].label} value={appName} maxLength={80} onChangeText={setAppName} placeholderTextColor={theme.textMuted} style={styles.input} />
                <Text style={styles.label}>Notes (optional)</Text>
                <TextInput accessibilityLabel="Notes" value={notes} onChangeText={setNotes} maxLength={1000} multiline placeholderTextColor={theme.textMuted} style={[styles.input, styles.notes]} />
                {!locked && (
                  <>
                    <View style={styles.choice}>
                      <View style={styles.flex}><Text style={styles.name}>Keep this balance separate</Text><Text style={styles.body}>Settle this bill on its own.</Text></View>
                      <Switch accessibilityLabel="Keep this balance separate" value={separate} onValueChange={setSeparate} />
                    </View>
                  </>
                )}

              </View>
            )}
          </View>
        </ScrollView>
        {desktop && (
          <ScrollView style={styles.reviewColumn} contentContainerStyle={styles.reviewColumnContent}
            keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={styles.review}>
              <View style={styles.reviewHeading}>
                <WorkspaceIcon color="violet"><ReceiptText size={19} color={theme.info} /></WorkspaceIcon>
                <Text accessibilityRole="header" style={styles.reviewTitle}>Expense summary</Text>
              </View>
              <View style={styles.reviewTotal}>
                <Text style={styles.body}>Bill total</Text>
                <Text style={styles.reviewAmount} numberOfLines={1} adjustsFontSizeToFit>{total === null ? '—' : formatINR(total)}</Text>
              </View>
              <View style={styles.reviewRow}>
                <Text style={styles.body}>Paid by</Text><Text style={styles.reviewValue} numberOfLines={1}>{payerLabel}</Text>
              </View>
              <View style={styles.reviewRow}>
                <Text style={styles.body}>Category</Text><Text style={styles.reviewValue} numberOfLines={1}>{CATEGORY_MAP[category]?.label}</Text>
              </View>
              <View style={styles.reviewRow}>
                <Text style={styles.body}>Split</Text><Text style={styles.reviewValue}>{mode === 'personal' ? 'Just me' : method === 'equal' ? 'Equally' : 'By item'}</Text>
              </View>
              {mode === 'shared' && (
                <View style={styles.reviewRow}>
                  <Text style={styles.body}>Your share</Text>
                  <Text style={styles.reviewValue}>{total !== null && participants.length >= minimumPeople ? formatINR(ownShare) : '—'}</Text>
                </View>
              )}
              {items.length > 0 && (
                <View style={styles.reviewRow}>
                  <Text style={styles.body}>Items subtotal</Text><Text style={styles.reviewValue}>{formatINR(subtotal)}</Text>
                </View>
              )}
              <View style={styles.reviewActions}>{saveControls}</View>
            </View>
          </ScrollView>
        )}
      </View>

      {!desktop && <View style={styles.footer}>{saveControls}</View>}

      <Modal visible={picker !== null} transparent animationType="fade" onRequestClose={() => setPicker(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.overlay}>
          <View accessibilityViewIsModal style={styles.dialog}>
            <View style={styles.line}>
              <Text accessibilityRole="header" style={styles.dialogTitle}>
                {picker === 'itemPayer' ? `Who paid for ${items.find((item) => item.id === payerItemId)?.item_name ?? 'this item'}?` : picker === 'payer' ? 'Who paid?' : 'Choose people'}
              </Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close picker" style={styles.step} onPress={() => setPicker(null)}><X size={20} color={theme.textPrimary} /></Pressable>
            </View>
            <FlatList data={searchResults} keyExtractor={(friend) => String(friend.id)} keyboardShouldPersistTaps="handled" style={styles.pickerList}
              ListHeaderComponent={(
                <>
                  {picker === 'payer' || picker === 'itemPayer' ? (
                    <>
                      <Pressable accessibilityRole="button" style={styles.pickerRow} onPress={() => changePayer('you')}><Text style={styles.name}>You</Text>{(picker === 'itemPayer' && payerItemId !== null ? (itemPayers[payerItemId] ?? payer) : payer) === 'you' && <Check size={18} color={theme.success} />}</Pressable>
                      {picker === 'payer' && <Pressable accessibilityRole="button" style={styles.pickerRow} onPress={() => changePayer('unpaid')}><Text style={styles.name}>No one yet</Text>{payer === 'unpaid' && <Check size={18} color={theme.success} />}</Pressable>}
                    </>
                  ) : (
                    <>
                      <View style={styles.choice}><Text style={styles.name}>Include you</Text><Switch accessibilityLabel="Include you" value={includeMe} onValueChange={setIncludeMe} /></View>
                      {groups.length > 0 && (
                        <View style={styles.wrap}>
                          {groups.map((group) => <Pressable key={group.id} style={styles.chip} accessibilityRole="button"
                            onPress={() => setSelected((ids) => [...new Set([...ids, ...group.members.map(({ id }) => id)])])}><Text style={styles.name}>{group.name}</Text></Pressable>)}
                        </View>
                      )}
                    </>
                  )}
                  {contacts.length > 6 && <TextInput accessibilityLabel="Find a friend" placeholder="Find a friend" value={query} onChangeText={setQuery} placeholderTextColor={theme.textMuted} style={styles.input} />}
                </>
              )}
              ListEmptyComponent={<Text style={styles.body}>{contacts.length ? 'No matching friends.' : 'Add a friend in People to share bills.'}</Text>}
              renderItem={({ item }) => renderContact(item)} />
            {picker === 'participants' && <LedgerAction onPress={() => setPicker(null)}>Done</LedgerAction>}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const createStyles = (theme: AppTheme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.canvas },
  page: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 18 },
  widePage: { paddingTop: 23, paddingBottom: 21, paddingRight: 2 },
  workspace: { flex: 1, minWidth: 0 },
  wideWorkspace: { flexDirection: 'row', width: '100%', maxWidth: WORKSPACE_WIDTH, alignSelf: 'center', paddingHorizontal: 27, gap: 16 },
  scroller: { flex: 1, minWidth: 0, minHeight: 0 },
  form: { flex: 1, minWidth: 0, gap: 13 },
  amountPanel: { paddingHorizontal: 17, paddingVertical: 12, borderRadius: 15, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.mode === 'dark' ? '#222D23' : '#EBEEDB' },
  reviewColumn: { flexGrow: 0, flexShrink: 0, width: '33%', minWidth: 228 },
  reviewColumnContent: { paddingTop: 84, paddingBottom: 21 },
  review: { padding: 13, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, borderRadius: 15, gap: 5 },
  reviewHeading: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 5 },
  reviewTitle: { flexShrink: 1, color: theme.textPrimary, fontSize: 17, fontWeight: '800' },
  reviewTotal: { backgroundColor: theme.field, borderRadius: 9, borderColor: theme.border, borderWidth: 1, padding: 10, gap: 3, marginBottom: 3 },
  reviewAmount: { color: theme.textPrimary, fontSize: 30, fontWeight: '800', letterSpacing: -0.7, fontVariant: ['tabular-nums'] },
  reviewRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 7, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
  reviewValue: { flexShrink: 1, textAlign: 'right', color: theme.textPrimary, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  reviewActions: { marginTop: 7, gap: 5 },
  amountRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  currency: { fontSize: 30, color: theme.textPrimary, fontWeight: '700' },
  amount: { flex: 1, minWidth: 0, minHeight: 62, paddingVertical: 4, color: theme.textPrimary, fontSize: 42, fontWeight: '800', fontVariant: ['tabular-nums'] },
  resetAmount: { minHeight: 44, justifyContent: 'center' },
  label: { color: theme.textPrimary, fontSize: 14, fontWeight: '700' },
  field: { gap: 6 },
  input: { minHeight: 48, borderRadius: 11, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.field, color: theme.textPrimary, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16 },
  notes: { minHeight: 70, textAlignVertical: 'top' },
  itemPrice: { width: 74 },
  itemNameInput: { minWidth: 80 },
  choice: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 9, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, borderRadius: 11 },
  inline: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  flex: { flex: 1 },
  name: { color: theme.textPrimary, fontWeight: '700', fontSize: 14 },
  body: { color: theme.textSecondary, fontSize: 13 },
  panel: { padding: 12, gap: 10, backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1, borderRadius: 14 },
  preview: { flexDirection: 'row', gap: 8, alignItems: 'center', padding: 13, borderRadius: 10, backgroundColor: theme.surfaceElevated },
  previewAmount: { color: theme.textPrimary, fontSize: 24, fontWeight: '800', fontVariant: ['tabular-nums'] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 11, borderRadius: 10, borderColor: theme.border, borderWidth: 1 },
  selectedChip: { backgroundColor: theme.primaryTint, borderColor: theme.primary },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingVertical: 3 },
  receiptItem: { gap: 5, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: theme.border },
  step: { alignItems: 'center', justifyContent: 'center', minWidth: 44, minHeight: 44, backgroundColor: theme.surfaceElevated, borderRadius: 9 },
  footer: { width: '100%', maxWidth: 640, alignSelf: 'center', backgroundColor: theme.canvas, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border, paddingHorizontal: 18, paddingTop: 8, paddingBottom: 10, gap: 6 },
  error: { color: theme.danger, fontSize: 14, fontWeight: '700' },
  overlay: { flex: 1, padding: 18, backgroundColor: theme.overlayBg, alignItems: 'center', justifyContent: 'center' },
  dialog: { width: '100%', maxWidth: 450, maxHeight: '85%', gap: 9, padding: 16, backgroundColor: theme.surface, borderRadius: 16 },
  dialogTitle: { color: theme.textPrimary, fontSize: 21, fontWeight: '800' },
  pickerList: { flexGrow: 0, maxHeight: 360 },
  pickerRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
});
