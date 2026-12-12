import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, HelperText, IconButton, SegmentedButtons, Text, TextInput } from 'react-native-paper';

import { Screen } from '@/components/Screen';
import { currentTerms, useRpc, useTenancy, type Terms } from '@/features/tenancies/api';
import { paiseToRupeesInput, rupeesToPaise } from '@/lib/money';

const money = (v: number | undefined) => (v ? paiseToRupeesInput(v) : '');

export default function TermsEditor() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: t } = useTenancy(id);
  if (!t) return <ActivityIndicator style={styles.loader} />;
  return <Editor tenancyId={t.id} initial={currentTerms(t)} />;
}

function Editor({ tenancyId, initial }: { tenancyId: string; initial?: Terms }) {
  const send = useRpc<{ p_tenancy: string; terms: Record<string, unknown> }>('send_terms');
  const [startDate, setStartDate] = useState(initial?.start_date ?? '');
  const [rent, setRent] = useState(money(initial?.monthly_rent));
  const [dueDay, setDueDay] = useState(String(initial?.due_day ?? 5));
  const [deposit, setDeposit] = useState(money(initial?.security_deposit));
  const [maintenance, setMaintenance] = useState(money(initial?.maintenance));
  const [elecKind, setElecKind] = useState<Terms['electricity_rule']['kind']>(initial?.electricity_rule.kind ?? 'actual');
  const [elecAmt, setElecAmt] = useState(money(initial?.electricity_rule.amount));
  const [waterKind, setWaterKind] = useState<Terms['water_rule']['kind']>(initial?.water_rule.kind ?? 'included');
  const [waterAmt, setWaterAmt] = useState(money(initial?.water_rule.amount));
  const [lateFee, setLateFee] = useState(money(initial?.late_fee));
  const [notice, setNotice] = useState(String(initial?.notice_period_days ?? 30));
  const [lockIn, setLockIn] = useState(String(initial?.lock_in_months ?? 0));
  const [escalation, setEscalation] = useState(String(initial?.escalation_pct ?? 5));
  const [clauses, setClauses] = useState<string[]>(initial?.custom_clauses ?? []);
  const [clause, setClause] = useState('');
  const [err, setErr] = useState<string | null>(null);

  function submit() {
    setErr(null);
    const p = (s: string) => (s.trim() ? rupeesToPaise(s) : 0);
    const amounts = { rent: p(rent), deposit: p(deposit), maintenance: p(maintenance), lateFee: p(lateFee), elec: p(elecAmt), water: p(waterAmt) };
    if (Object.values(amounts).some((v) => v == null)) return setErr('Check the amounts: use rupees, e.g. 15000.');
    if (!amounts.rent) return setErr('Monthly rent is required.');
    const day = Number(dueDay);
    if (!Number.isInteger(day) || day < 1 || day > 28) return setErr('Due day must be between 1 and 28.');
    if (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return setErr('Start date format is YYYY-MM-DD.');
    const ints = [notice, lockIn].map(Number);
    if (ints.some((n) => !Number.isInteger(n) || n < 0)) return setErr('Notice and lock-in must be whole numbers.');
    const esc = Number(escalation);
    if (!Number.isFinite(esc) || esc < 0 || esc > 50) return setErr('Yearly increase must be 0–50%.');

    send.mutate(
      {
        p_tenancy: tenancyId,
        terms: {
          start_date: startDate || null,
          monthly_rent: amounts.rent,
          due_day: day,
          security_deposit: amounts.deposit,
          maintenance: amounts.maintenance,
          electricity_rule: { kind: elecKind, ...(elecKind !== 'actual' ? { amount: amounts.elec } : {}) },
          water_rule: { kind: waterKind, ...(waterKind === 'fixed' ? { amount: amounts.water } : {}) },
          late_fee: amounts.lateFee,
          notice_period_days: ints[0],
          lock_in_months: ints[1],
          escalation_pct: esc,
          custom_clauses: clauses,
        },
      },
      { onSuccess: () => router.back() },
    );
  }

  return (
    <Screen
      edges={['bottom']}
      footer={
        <Button mode="contained" onPress={submit} loading={send.isPending} disabled={send.isPending}>
          Send to tenant
        </Button>
      }
    >
      <TextInput label="Start date (YYYY-MM-DD)" mode="outlined" value={startDate} onChangeText={setStartDate} />
      <View style={styles.row}>
        <TextInput label="Monthly rent ₹" mode="outlined" value={rent} onChangeText={setRent} keyboardType="decimal-pad" style={styles.flex} />
        <TextInput label="Due day" mode="outlined" value={dueDay} onChangeText={setDueDay} keyboardType="number-pad" style={styles.small} />
      </View>
      <View style={styles.row}>
        <TextInput label="Security deposit ₹" mode="outlined" value={deposit} onChangeText={setDeposit} keyboardType="decimal-pad" style={styles.flex} />
        <TextInput label="Maintenance ₹/mo" mode="outlined" value={maintenance} onChangeText={setMaintenance} keyboardType="decimal-pad" style={styles.flex} />
      </View>

      <Text variant="titleSmall">Electricity</Text>
      <SegmentedButtons
        value={elecKind}
        onValueChange={(v) => setElecKind(v as typeof elecKind)}
        buttons={[
          { value: 'actual', label: 'Actual bill' },
          { value: 'per_unit', label: 'Per unit' },
          { value: 'fixed', label: 'Fixed' },
        ]}
      />
      {elecKind !== 'actual' && (
        <TextInput
          label={elecKind === 'per_unit' ? '₹ per unit' : '₹ per month'}
          mode="outlined"
          value={elecAmt}
          onChangeText={setElecAmt}
          keyboardType="decimal-pad"
        />
      )}
      <Text variant="titleSmall">Water</Text>
      <SegmentedButtons
        value={waterKind}
        onValueChange={(v) => setWaterKind(v as typeof waterKind)}
        buttons={[
          { value: 'included', label: 'Included' },
          { value: 'actual', label: 'Actual bill' },
          { value: 'fixed', label: 'Fixed' },
        ]}
      />
      {waterKind === 'fixed' && (
        <TextInput label="₹ per month" mode="outlined" value={waterAmt} onChangeText={setWaterAmt} keyboardType="decimal-pad" />
      )}

      <View style={styles.row}>
        <TextInput label="Late fee ₹" mode="outlined" value={lateFee} onChangeText={setLateFee} keyboardType="decimal-pad" style={styles.flex} />
        <TextInput label="Notice (days)" mode="outlined" value={notice} onChangeText={setNotice} keyboardType="number-pad" style={styles.flex} />
      </View>
      <View style={styles.row}>
        <TextInput label="Lock-in (months)" mode="outlined" value={lockIn} onChangeText={setLockIn} keyboardType="number-pad" style={styles.flex} />
        <TextInput label="Yearly increase %" mode="outlined" value={escalation} onChangeText={setEscalation} keyboardType="decimal-pad" style={styles.flex} />
      </View>

      <Text variant="titleSmall">Other clauses</Text>
      {clauses.map((c, i) => (
        <View key={i} style={[styles.row, styles.center]}>
          <Text style={styles.flex}>
            {i + 1}. {c}
          </Text>
          <IconButton icon="close" size={18} onPress={() => setClauses(clauses.filter((_, j) => j !== i))} />
        </View>
      ))}
      <View style={[styles.row, styles.center]}>
        <TextInput label="e.g. No pets" mode="outlined" value={clause} onChangeText={setClause} style={styles.flex} />
        <IconButton
          icon="plus"
          mode="contained"
          disabled={!clause.trim()}
          onPress={() => {
            setClauses([...clauses, clause.trim()]);
            setClause('');
          }}
        />
      </View>
      <HelperText type="error" visible={!!(err || send.error)}>
        {err || send.error?.message}
      </HelperText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 48 },
  row: { flexDirection: 'row', gap: 12 },
  center: { alignItems: 'center' },
  flex: { flex: 1 },
  small: { width: 96 },
});
