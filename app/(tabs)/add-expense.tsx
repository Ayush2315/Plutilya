import { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  Alert,
  Image,
  ActivityIndicator,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import {
  Image as ImageIcon,
  Camera,
  Sparkles,
  Plus,
  Minus,
  X,
  Check,
  Receipt,
} from 'lucide-react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { CATEGORIES, POPULAR_APPS } from '../../src/constants/categories';
import { addExpense } from '../../src/db/expensesRepo';
import {
  saveExpenseWithItems,
  getDistinctPastItems,
  type ItemInput,
} from '../../src/db/itemsRepo';
import { getAllFriends } from '../../src/db/groupsRepo';
import { getSetting } from '../../src/db/settingsRepo';
import {
  searchItemSuggestions,
  type ItemSuggestion,
} from '../../src/constants/itemCatalog';
import {
  extractBillFromImage,
  getDemoZeptoBill,
  type ParsedBillResult,
} from '../../src/services/billOcr';
import { recordAppCheckinAndEvaluate } from '../../src/services/achievementsEngine';
import { useViceFeedback } from '../../src/context/ViceFeedbackContext';
import { showNotice } from '../../src/utils/dialogs';
import type { ExpensePaymentState, ExpenseSource, Friend } from '../../src/types/models';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import { hardShadow, MONO_FONT, TABULAR_NUMS, type AppTheme } from '../../src/theme/theme';
import { CategoryIcon } from '../../src/components/ui/CategoryIcon';
import {
  FadeSlideIn,
  ShimmerSweep,
  SpringButton,
} from '../../src/components/ui/Motion';
import { ViceCardArt, ViceGlassCard, ViceScreen } from '../../src/components/ui/ViceArt';

interface ItemRow {
  key: string;
  item_name: string;
  unit_price: number;
  quantity: number;
}

const QUICK_AMOUNTS = [100, 250, 500, 1000];

let _itemKey = 0;
function nextKey() {
  return `item-${++_itemKey}`;
}

export default function AddExpenseScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isWide = width >= 860;
  const { theme: THEME, getCatTheme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { celebrateSecrets } = useViceFeedback();

  // ── Core fields ──────────────────────────────
  const [amount, setAmount] = useState('');
  const [merchant, setMerchant] = useState('');
  const [category, setCategory] = useState('');
  const [appKey, setAppKey] = useState('');
  const [customApp, setCustomApp] = useState('');
  const [notes, setNotes] = useState('');
  const { user } = useAuth();
  const [paidByFriendId, setPaidByFriendId] = useState<number | null>(null);
  const [paymentState, setPaymentState] = useState<ExpensePaymentState>('paid');
  const [isImmutable, setIsImmutable] = useState(false);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [expenseSource, setExpenseSource] = useState<ExpenseSource>('manual');
  const [saving, setSaving] = useState(false);

  // ── OCR scan state ───────────────────────────
  const [scanImageUri, setScanImageUri] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const skipNextAmountSync = useRef(false);

  // ── Itemize toggle ───────────────────────────
  const [itemize, setItemize] = useState(false);
  const [items, setItems] = useState<ItemRow[]>([]);

  // ── Autocomplete state ───────────────────────
  const [itemQuery, setItemQuery] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const [suggestions, setSuggestions] = useState<ItemSuggestion[]>([]);
  const [pastItems, setPastItems] = useState<ItemSuggestion[]>([]);

  useFocusEffect(
    useCallback(() => {
      resetForm();
      getDistinctPastItems().then(setPastItems);
      getAllFriends().then(setFriends);
    }, []),
  );

  useEffect(() => {
    if (itemQuery.trim().length >= 1) {
      setSuggestions(searchItemSuggestions(itemQuery, pastItems));
    } else {
      setSuggestions([]);
    }
  }, [itemQuery, pastItems]);

  useEffect(() => {
    if (skipNextAmountSync.current) {
      skipNextAmountSync.current = false;
      return;
    }
    if (itemize && items.length > 0) {
      const total = items.reduce((s, i) => s + i.unit_price * i.quantity, 0);
      setAmount(total.toFixed(2));
    }
  }, [items, itemize]);

  function resetForm() {
    setAmount('');
    setMerchant('');
    setCategory('');
    setAppKey('');
    setCustomApp('');
    setNotes('');
    setPaidByFriendId(null);
    setPaymentState('paid');
    setIsImmutable(false);
    setExpenseSource('manual');
    setScanImageUri(null);
    setScanning(false);
    setItemize(false);
    setItems([]);
    setItemQuery('');
    setItemPrice('');
    setSuggestions([]);
  }

  function applyParsedBill(parsed: ParsedBillResult) {
    setMerchant(parsed.merchant);
    setCategory(parsed.category.toLowerCase());

    if (parsed.app_name) {
      const targetApp = parsed.app_name.toLowerCase();
      const matched = POPULAR_APPS.find(
        (a) => a.key !== 'other' && a.label.toLowerCase() === targetApp,
      );
      if (matched) {
        setAppKey(matched.key);
        setCustomApp('');
      } else {
        setAppKey('other');
        setCustomApp(parsed.app_name);
      }
    } else {
      setAppKey('');
      setCustomApp('');
    }

    skipNextAmountSync.current = true;
    setItemize(true);
    setItems(
      parsed.items.map((it) => ({
        key: nextKey(),
        item_name: it.item_name,
        unit_price: it.unit_price,
        quantity: it.quantity,
      })),
    );
    setAmount(parsed.total_amount.toFixed(2));
    setExpenseSource('ocr');
  }

  async function handlePickImage(mode: 'gallery' | 'camera') {
    const perm =
      mode === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!perm.granted) {
      showNotice(
        'Permission Needed',
        mode === 'camera'
          ? 'Please grant camera permission to take a photo of your bill.'
          : 'Please grant photo library access to pick a bill screenshot.',
      );
      return;
    }

    const options: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['images'],
      base64: true,
      quality: 0.7,
    };

    const result =
      mode === 'camera'
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);

    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    setScanImageUri(asset.uri);

    const apiKey = await getSetting('gemini_api_key');
    if (!apiKey) {
      if (Platform.OS === 'web') {
        showNotice(
          'Gemini API Key Needed',
          'Add your Google AI Studio key in Settings to scan bills, or click Demo Bill.',
        );
      } else {
        Alert.alert(
          'Gemini API Key Needed',
          'Add your free Google AI Studio key in Settings, or use Demo Bill.',
          [
            {
              text: 'Go to Settings',
              onPress: () => router.navigate('/(tabs)/settings'),
            },
            { text: 'OK' },
          ],
        );
      }
      return;
    }

    if (!asset.base64) {
      showNotice('Scan Error', 'Could not read image data. Please try again.');
      return;
    }

    setScanning(true);
    try {
      const parsed = await extractBillFromImage(
        asset.base64,
        asset.mimeType ?? 'image/jpeg',
        apiKey,
      );
      applyParsedBill(parsed);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to extract bill items.';
      showNotice('Scan Failed', msg);
    } finally {
      setScanning(false);
    }
  }

  function handleDemoBill() {
    setScanImageUri(null);
    applyParsedBill(getDemoZeptoBill());
  }

  function resolvedAppName(): string | null {
    if (!appKey) return null;
    if (appKey === 'other') return customApp.trim() || null;
    return POPULAR_APPS.find((a) => a.key === appKey)?.label ?? null;
  }

  function addItem(name: string, price: number) {
    const existing = items.find(
      (i) => i.item_name.toLowerCase() === name.toLowerCase() && i.unit_price === price,
    );
    if (existing) {
      setItems((prev) =>
        prev.map((i) =>
          i.key === existing.key ? { ...i, quantity: i.quantity + 1 } : i,
        ),
      );
    } else {
      setItems((prev) => [
        ...prev,
        { key: nextKey(), item_name: name, unit_price: price, quantity: 1 },
      ]);
    }
    setItemQuery('');
    setItemPrice('');
    setSuggestions([]);
  }

  function handleAddCustomItem() {
    const name = itemQuery.trim();
    const price = parseFloat(itemPrice);
    if (!name) {
      showNotice('Missing Item', 'Enter an item name.');
      return;
    }
    if (isNaN(price) || price <= 0) {
      showNotice('Invalid Price', 'Enter a positive item price.');
      return;
    }
    addItem(name, price);
  }

  function updateQty(key: string, delta: number) {
    setItems((prev) =>
      prev
        .map((i) => (i.key === key ? { ...i, quantity: i.quantity + delta } : i))
        .filter((i) => i.quantity > 0),
    );
  }

  function removeItem(key: string) {
    setItems((prev) => prev.filter((i) => i.key !== key));
  }

  async function handleSave() {
    const numAmount = parseFloat(amount);
    if (!amount || isNaN(numAmount) || numAmount <= 0) {
      showNotice('Invalid Amount', 'Enter a positive ₹ amount.');
      return;
    }
    if (!merchant.trim()) {
      showNotice('Missing Title', 'Enter a merchant or title.');
      return;
    }
    if (!category) {
      showNotice('No Category', 'Pick a category.');
      return;
    }

    setSaving(true);
    try {
      const input = {
        amount: Math.round(numAmount * 100) / 100,
        merchant: merchant.trim(),
        category,
        app_name: resolvedAppName(),
        notes: notes.trim() || null,
        source: expenseSource,
        paid_by_friend_id: paymentState === 'unpaid' ? null : paidByFriendId,
        payment_state: paymentState,
        created_by_user_id: user?.id ?? null,
        is_immutable: isImmutable,
      };

      let savedId: number;
      if (itemize && items.length > 0) {
        const itemInputs: ItemInput[] = items.map((i) => ({
          item_name: i.item_name,
          unit_price: i.unit_price,
          quantity: i.quantity,
        }));
        savedId = await saveExpenseWithItems(input, itemInputs);
      } else {
        savedId = await addExpense(input);
      }

      const unlocked = await recordAppCheckinAndEvaluate({
        justLoggedExpenseAt: new Date(),
      });
      if (unlocked.length > 0) celebrateSecrets(unlocked);

      if (Platform.OS === 'web') {
        showNotice('Expense Saved', `₹${input.amount.toFixed(2)} added to Plutilya.`);
        resetForm();
        router.push(`/expense/${savedId}` as `/expense/${string}`);
      } else {
        Alert.alert('✅ Saved!', `₹${input.amount.toFixed(2)} added.`, [
          {
            text: 'Split / View',
            onPress: () =>
              router.push(`/expense/${savedId}` as `/expense/${string}`),
          },
          { text: 'Dashboard', onPress: () => router.navigate('/(tabs)/dashboard') },
        ]);
        resetForm();
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Unknown error';
      showNotice('Error', msg);
    } finally {
      setSaving(false);
    }
  }

  const itemsTotal = items.reduce((s, i) => s + i.unit_price * i.quantity, 0);

  return (
    <ViceScreen>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <View style={[styles.layoutGrid, isWide && styles.layoutGridWide]}>
            {/* ═══ Left Column: Hero Amount + Scan Receipt ═══ */}
            <View style={isWide ? styles.colLeft : undefined}>
              <FadeSlideIn delay={0}>
                <LinearGradient
                  colors={THEME.heroGradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={[styles.amountHeroCard, hardShadow('lg', THEME.yellow)]}
                >
                  <ViceCardArt />
                  <ShimmerSweep />
                  <Text style={styles.amountOverline}>DROP AMOUNT</Text>
                  <View style={styles.amountCenterRow}>
                    <Text style={styles.rupeeSign}>₹</Text>
                    <TextInput
                      style={styles.heroAmountInput}
                      placeholder="0.00"
                      placeholderTextColor={THEME.textSubtle}
                      keyboardType="numeric"
                      value={amount}
                      onChangeText={setAmount}
                    />
                  </View>
                  <View style={styles.quickAmtRow}>
                    {QUICK_AMOUNTS.map((val) => (
                      <SpringButton
                        key={val}
                        onPress={() => setAmount(String(val))}
                        scaleTo={0.94}
                      >
                        <View style={styles.quickAmtPill}>
                          <Text style={styles.quickAmtText}>₹{val}</Text>
                        </View>
                      </SpringButton>
                    ))}
                  </View>
                  {itemize && items.length > 0 && (
                    <View style={styles.autoBadge}>
                      <Text style={styles.autoBadgeText}>AUTO-SYNCED FROM ITEMS</Text>
                    </View>
                  )}
                </LinearGradient>
              </FadeSlideIn>

              <FadeSlideIn delay={60}>
                <ViceGlassCard style={styles.scanCard}>
                  <Text style={styles.scanTitle}>SCAN BILL OR SCREENSHOT</Text>
                  <View style={styles.scanBtnRow}>
                    <SpringButton
                      onPress={() => handlePickImage('gallery')}
                      disabled={scanning}
                      containerStyle={{ flex: 1 }}
                      style={{ flex: 1 }}
                    >
                      <View style={styles.scanBtn}>
                        <ImageIcon size={15} color={THEME.textPrimary} />
                        <Text style={styles.scanBtnText}>Gallery</Text>
                      </View>
                    </SpringButton>
                    <SpringButton
                      onPress={() => handlePickImage('camera')}
                      disabled={scanning}
                      containerStyle={{ flex: 1 }}
                      style={{ flex: 1 }}
                    >
                      <View style={styles.scanBtn}>
                        <Camera size={15} color={THEME.textPrimary} />
                        <Text style={styles.scanBtnText}>Camera</Text>
                      </View>
                    </SpringButton>
                    <SpringButton
                      onPress={handleDemoBill}
                      disabled={scanning}
                      containerStyle={{ flex: 1 }}
                      style={{ flex: 1 }}
                    >
                      <View style={[styles.scanBtn, styles.demoBtn]}>
                        <Sparkles size={15} color={THEME.yellowInk} />
                        <Text style={styles.demoBtnText}>Demo Bill</Text>
                      </View>
                    </SpringButton>
                  </View>

                  {(scanImageUri || scanning) && (
                    <View style={styles.previewRow}>
                      {scanImageUri && (
                        <Image source={{ uri: scanImageUri }} style={styles.previewThumb} />
                      )}
                      <View style={styles.previewInfo}>
                        {scanning ? (
                          <View style={styles.scanningRow}>
                            <ActivityIndicator size="small" color={THEME.primaryGlow} />
                            <Text style={styles.scanningText}>Extracting items…</Text>
                          </View>
                        ) : (
                          <View style={styles.scanningRow}>
                            <Check size={15} color={THEME.success} />
                            <Text style={styles.previewReadyText}>
                              {expenseSource === 'ocr'
                                ? 'Bill extracted — review items'
                                : 'Image selected'}
                            </Text>
                          </View>
                        )}
                      </View>
                    </View>
                  )}
                </ViceGlassCard>
              </FadeSlideIn>
            </View>

            {/* ═══ Right Column: Merchant, Category, Items, CTA ═══ */}
            <View style={isWide ? styles.colRight : undefined}>
              <FadeSlideIn delay={90}>
                <ViceGlassCard style={styles.formCard}>
                  <Text style={[styles.label, { marginTop: 0 }]}>Merchant / Title</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="e.g. Zepto late night snacks"
                    placeholderTextColor={THEME.textMuted}
                    value={merchant}
                    onChangeText={setMerchant}
                  />

                  <Text style={styles.label}>Paid By</Text>
                  <View style={styles.chipWrapGrid}>
                    <SpringButton
                      onPress={() => {
                        setPaymentState('paid');
                        setPaidByFriendId(null);
                      }}
                      scaleTo={0.95}
                    >
                      <View
                        style={[
                          styles.chip,
                          paymentState === 'paid' &&
                            paidByFriendId === null &&
                            styles.chipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipLabel,
                            paymentState === 'paid' &&
                              paidByFriendId === null &&
                              styles.chipLabelActive,
                          ]}
                        >
                          Me (You Paid)
                        </Text>
                      </View>
                    </SpringButton>
                    <SpringButton
                      onPress={() => {
                        setPaymentState('unpaid');
                        setPaidByFriendId(null);
                      }}
                      scaleTo={0.95}
                    >
                      <View
                        style={[
                          styles.chip,
                          paymentState === 'unpaid' && styles.chipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipLabel,
                            paymentState === 'unpaid' && styles.chipLabelActive,
                          ]}
                        >
                          No One Paid Yet
                        </Text>
                      </View>
                    </SpringButton>
                    {friends.map((f) => {
                      const active =
                        paymentState === 'paid' && paidByFriendId === f.id;
                      return (
                        <SpringButton
                          key={f.id}
                          onPress={() => {
                            setPaymentState('paid');
                            setPaidByFriendId(f.id);
                          }}
                          scaleTo={0.95}
                        >
                          <View style={[styles.chip, active && styles.chipActive]}>
                            <Text
                              style={[
                                styles.chipLabel,
                                active && styles.chipLabelActive,
                              ]}
                            >
                              {f.name}
                            </Text>
                          </View>
                        </SpringButton>
                      );
                    })}
                  </View>

                  <Text style={styles.label}>Category</Text>
                  <View style={styles.pillGrid}>
                    {CATEGORIES.map((c) => {
                      const catTheme = getCatTheme(c.key);
                      const active = category === c.key;
                      return (
                        <View key={c.key} style={styles.catPillWrap}>
                          <SpringButton
                            onPress={() => setCategory(c.key)}
                            scaleTo={0.96}
                          >
                            <View
                              style={[
                                styles.catPill,
                                active && {
                                  backgroundColor: catTheme.bg,
                                  borderColor: catTheme.color,
                                },
                              ]}
                            >
                              <CategoryIcon category={c.key} size="sm" />
                              <Text
                                style={[
                                  styles.catPillLabel,
                                  active && { color: THEME.textPrimary, fontWeight: '800' },
                                ]}
                              >
                                {c.label}
                              </Text>
                            </View>
                          </SpringButton>
                        </View>
                      );
                    })}
                  </View>

                  <View style={styles.itemizeCard}>
                    <View style={styles.toggleRow}>
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <Text style={styles.toggleLabel}>Immutable / Separate Balance</Text>
                        <Text style={styles.toggleSub}>
                          Don&apos;t net with other spends · Creator-only settle
                        </Text>
                      </View>
                      <Switch
                        value={isImmutable}
                        onValueChange={setIsImmutable}
                        trackColor={{ false: THEME.border, true: THEME.yellow }}
                        thumbColor={isImmutable ? THEME.yellowInk : THEME.textSecondary}
                      />
                    </View>
                  </View>

                  <Text style={styles.label}>App Used</Text>
                  <View style={styles.chipWrapGrid}>
                    {POPULAR_APPS.map((a) => {
                      const active = appKey === a.key;
                      return (
                        <SpringButton
                          key={a.key}
                          onPress={() => setAppKey(active ? '' : a.key)}
                          scaleTo={0.95}
                        >
                          <View style={[styles.chip, active && styles.chipActive]}>
                            <Text style={[styles.chipLabel, active && styles.chipLabelActive]}>
                              {a.label}
                            </Text>
                          </View>
                        </SpringButton>
                      );
                    })}
                  </View>
                  {appKey === 'other' && (
                    <TextInput
                      style={[styles.input, { marginTop: 8 }]}
                      placeholder="Enter custom app name"
                      placeholderTextColor={THEME.textMuted}
                      value={customApp}
                      onChangeText={setCustomApp}
                    />
                  )}

                  {/* Itemize Order */}
                  <View style={styles.itemizeCard}>
                    <View style={styles.toggleRow}>
                      <View style={styles.toggleTitleRow}>
                        <Receipt size={17} color={THEME.primaryGlow} />
                        <Text style={styles.toggleLabel}>Itemize Order</Text>
                      </View>
                      <Switch
                        value={itemize}
                        onValueChange={setItemize}
                        trackColor={{ false: '#2A2347', true: 'rgba(255,95,162,0.5)' }}
                        thumbColor={itemize ? THEME.primaryGlow : '#9B8FB8'}
                      />
                    </View>

                    {itemize && (
                      <View style={styles.itemSection}>
                        <View style={styles.addItemRow}>
                          <TextInput
                            style={[styles.input, styles.itemNameInput]}
                            placeholder="Search or type item…"
                            placeholderTextColor={THEME.textMuted}
                            value={itemQuery}
                            onChangeText={setItemQuery}
                          />
                          <TextInput
                            style={[styles.input, styles.itemPriceInput]}
                            placeholder="₹"
                            placeholderTextColor={THEME.textMuted}
                            keyboardType="numeric"
                            value={itemPrice}
                            onChangeText={setItemPrice}
                          />
                          <SpringButton onPress={handleAddCustomItem}>
                            <View style={styles.addItemBtn}>
                              <Plus size={18} color="#FFFFFF" strokeWidth={2.6} />
                            </View>
                          </SpringButton>
                        </View>

                        {suggestions.length > 0 && (
                          <View style={styles.sugBox}>
                            {suggestions.map((s, i) => (
                              <TouchableOpacity
                                key={`sug-${i}`}
                                style={styles.sugRow}
                                onPress={() => addItem(s.name, s.defaultPrice)}
                              >
                                <Text style={styles.sugName} numberOfLines={1}>
                                  {s.name}
                                </Text>
                                <Text style={styles.sugPrice}>₹{s.defaultPrice}</Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                        )}

                        {items.map((item) => (
                          <View key={item.key} style={styles.itemRow}>
                            <View style={styles.itemInfo}>
                              <Text style={styles.itemName} numberOfLines={1}>
                                {item.item_name}
                              </Text>
                              <Text style={styles.itemUnit}>₹{item.unit_price} each</Text>
                            </View>
                            <View style={styles.stepper}>
                              <TouchableOpacity
                                style={styles.stepBtn}
                                onPress={() => updateQty(item.key, -1)}
                              >
                                <Minus size={14} color={THEME.textPrimary} />
                              </TouchableOpacity>
                              <Text style={styles.stepQty}>{item.quantity}</Text>
                              <TouchableOpacity
                                style={styles.stepBtn}
                                onPress={() => updateQty(item.key, 1)}
                              >
                                <Plus size={14} color={THEME.textPrimary} />
                              </TouchableOpacity>
                            </View>
                            <Text style={styles.itemSubtotal}>
                              ₹{(item.unit_price * item.quantity).toFixed(0)}
                            </Text>
                            <TouchableOpacity
                              onPress={() => removeItem(item.key)}
                              style={styles.itemDel}
                            >
                              <X size={15} color={THEME.danger} />
                            </TouchableOpacity>
                          </View>
                        ))}

                        {items.length > 0 && (
                          <View style={styles.itemsTotalRow}>
                            <Text style={styles.itemsTotalLabel}>Items Subtotal</Text>
                            <Text style={styles.itemsTotalValue}>
                              ₹{itemsTotal.toFixed(2)}
                            </Text>
                          </View>
                        )}
                      </View>
                    )}
                  </View>

                  <Text style={styles.label}>Notes (optional)</Text>
                  <TextInput
                    style={[styles.input, styles.notesInput]}
                    placeholder="Add order notes or split context…"
                    placeholderTextColor={THEME.textMuted}
                    value={notes}
                    onChangeText={setNotes}
                    multiline
                  />

                  <SpringButton
                    onPress={handleSave}
                    disabled={saving}
                    style={{ marginTop: 22 }}
                  >
                    <LinearGradient
                      colors={THEME.accentGradient}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={[styles.saveBtn, hardShadow('md')]}
                    >
                      <ShimmerSweep />
                      <Check size={18} color={THEME.yellowInk} strokeWidth={2.8} />
                      <Text style={styles.saveBtnText}>
                        {saving ? 'Saving…' : 'Save Expense'}
                      </Text>
                    </LinearGradient>
                  </SpringButton>
                </ViceGlassCard>
              </FadeSlideIn>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </ViceScreen>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
  flex: { flex: 1, backgroundColor: 'transparent' },
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 20, paddingBottom: 46, maxWidth: 1180, width: '100%', alignSelf: 'center' },

  layoutGrid: { flexDirection: 'column', gap: 16 },
  layoutGridWide: { flexDirection: 'row', alignItems: 'flex-start' },
  colLeft: { width: '40%', minWidth: 310, gap: 14 },
  colRight: { flex: 1 },

  /* Scan card */
  scanCard: {
    borderRadius: 12,
    padding: 16,
    marginTop: 14,
  },
  scanTitle: {
    fontFamily: MONO_FONT,
    color: THEME.textMuted,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.1,
    marginBottom: 10,
  },
  scanBtnRow: { flexDirection: 'row', gap: 8 },
  scanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 11,
    borderWidth: 1.5,
    borderColor: THEME.border,
  },
  demoBtn: {
    backgroundColor: THEME.yellow,
    borderColor: THEME.ctaBorder,
  },
  scanBtnText: { color: THEME.textPrimary, fontSize: 12, fontWeight: '800' },
  demoBtnText: { color: THEME.yellowInk, fontSize: 12, fontWeight: '900' },
  previewRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12, gap: 12 },
  previewThumb: {
    width: 44,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
  },
  previewInfo: { flex: 1 },
  scanningRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  scanningText: { color: THEME.primaryGlow, fontSize: 13, fontWeight: '600' },
  previewReadyText: { color: THEME.success, fontSize: 13, fontWeight: '700' },

  /* Hero Amount Card */
  amountHeroCard: {
    borderRadius: 12,
    paddingVertical: 26,
    paddingHorizontal: 18,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: THEME.borderCrisp,
    overflow: 'hidden',
  },
  amountOverline: {
    color: THEME.textSecondary,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
    opacity: 0.88,
  },
  amountCenterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    zIndex: 2,
    maxWidth: '100%',
  },
  rupeeSign: {
    color: THEME.primaryGlow,
    fontSize: 32,
    fontWeight: '900',
    marginRight: 6,
    flexShrink: 0,
  },
  heroAmountInput: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 42,
    fontWeight: '900',
    width: 170,
    textAlign: 'left',
    letterSpacing: -1,
    paddingVertical: 0,
  },
  quickAmtRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  quickAmtPill: {
    backgroundColor: THEME.field,
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  quickAmtText: {
    ...TABULAR_NUMS,
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '800',
  },
  autoBadge: {
    marginTop: 12,
    backgroundColor: THEME.primaryTint,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: 'rgba(255, 148, 196, 0.35)',
  },
  autoBadgeText: {
    color: THEME.primaryGlow,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },

  /* Form Card */
  formCard: {
    borderRadius: 24,
    padding: 18,
  },
  label: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '800',
    marginTop: 16,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.9,
  },
  input: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    color: THEME.textPrimary,
    fontSize: 15,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  notesInput: { minHeight: 72, textAlignVertical: 'top' },

  pillGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
  },
  catPillWrap: { width: '48.4%', flexGrow: 1 },
  catPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  catPillLabel: { color: THEME.textSecondary, fontSize: 13, fontWeight: '700' },

  chipWrapGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },
  chip: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  chipActive: {
    backgroundColor: THEME.primaryTint,
    borderColor: THEME.primaryGlow,
  },
  chipLabel: { color: THEME.textMuted, fontSize: 13, fontWeight: '700' },
  chipLabelActive: { color: THEME.primaryGlow, fontWeight: '800' },

  /* Itemize */
  itemizeCard: {
    backgroundColor: THEME.field,
    borderRadius: 16,
    padding: 14,
    marginTop: 18,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  toggleTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  toggleLabel: { color: THEME.textPrimary, fontSize: 15, fontWeight: '800' },
  toggleSub: { color: THEME.textMuted, fontSize: 11, marginTop: 2 },
  itemSection: { marginTop: 12 },
  addItemRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  itemNameInput: { flex: 1, paddingVertical: 10, fontSize: 14 },
  itemPriceInput: { width: 72, paddingVertical: 10, fontSize: 14, textAlign: 'center' },
  addItemBtn: {
    backgroundColor: THEME.primary,
    borderRadius: 12,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sugBox: {
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    marginTop: 8,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    overflow: 'hidden',
  },
  sugRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: THEME.border,
  },
  sugName: { color: THEME.textPrimary, fontSize: 14, flex: 1 },
  sugPrice: {
    ...TABULAR_NUMS,
    color: THEME.primaryGlow,
    fontSize: 14,
    fontWeight: '700',
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.surfaceElevated,
    borderRadius: 12,
    padding: 10,
    marginTop: 8,
    gap: 8,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  itemInfo: { flex: 1 },
  itemName: { color: THEME.textPrimary, fontSize: 14, fontWeight: '700' },
  itemUnit: { ...TABULAR_NUMS, color: THEME.textMuted, fontSize: 11, marginTop: 2 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: {
    backgroundColor: THEME.surface,
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: THEME.border,
  },
  stepQty: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '800',
    minWidth: 18,
    textAlign: 'center',
  },
  itemSubtotal: {
    ...TABULAR_NUMS,
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '800',
    minWidth: 46,
    textAlign: 'right',
  },
  itemDel: { padding: 4 },
  itemsTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 12,
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: THEME.border,
  },
  itemsTotalLabel: { color: THEME.textSecondary, fontSize: 13, fontWeight: '700' },
  itemsTotalValue: {
    ...TABULAR_NUMS,
    color: THEME.primaryGlow,
    fontSize: 15,
    fontWeight: '800',
  },

  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 10,
    paddingVertical: 15,
    borderWidth: 2,
    borderColor: THEME.ctaBorder,
    overflow: 'hidden',
  },
  saveBtnText: { color: THEME.yellowInk, fontSize: 16, fontWeight: '900', letterSpacing: 0.2 },
  });
