import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Card, List, Text } from 'react-native-paper';

import { MonthTable } from '@/components/MonthTable';
import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { useIssues } from '@/features/issues/api';
import { useProperties } from '@/features/properties/api';
import { financialYear, useExpenses } from '@/features/properties/owner';
import { esc, htmlToPdf, PDF_STYLE, sharePdf } from '@/lib/pdf';
import { useMyTenancies } from '@/features/tenancies/api';
import { today } from '@/features/tenancies/components';
import { monthly } from '@/lib/analytics';
import { allocate } from '@/lib/ledger';
import { formatINR } from '@/lib/money';
import { propertyTypeLabel } from '@/lib/types';

export default function Dashboard() {
  const { profile } = useAuth();
  const { data: properties = [] } = useProperties(profile?.id);
  const { data: tenancies = [] } = useMyTenancies('landlord', profile?.id);
  const { data: issues = [] } = useIssues();
  const { data: expenses = [] } = useExpenses();
  const [exporting, setExporting] = useState(false);

  async function exportReport() {
    setExporting(true);
    try {
      const rows = properties.map((p) => {
        const got = tenancies
          .filter((t) => t.property_id === p.id)
          .flatMap((t) => t.payments)
          .filter((x) => x.status === 'confirmed' && financialYear(x.paid_on) === fy)
          .reduce((s, x) => s + x.amount, 0);
        const spent = expenses.filter((e) => e.property_id === p.id && financialYear(e.spent_on) === fy).reduce((s, e) => s + e.amount, 0);
        return `<tr><td>${esc(p.title)}</td><td>${esc(propertyTypeLabel(p.type))}</td><td class="right">${formatINR(got)}</td><td class="right">${formatINR(spent)}</td><td class="right">${formatINR(got - spent)}</td></tr>`;
      });
      const html = `<html><head><meta charset="utf-8"/><style>${PDF_STYLE}</style></head><body>
        <h1>Rental income report</h1><p class="muted" style="text-align:center">${esc(profile?.name)} · ${fy}</p>
        <table><tr><th>Property</th><th>Type</th><th>Received</th><th>Expenses</th><th>Net</th></tr>${rows.join('')}
        <tr><th colspan="2">Total</th><th class="right">${formatINR(fyIncome)}</th><th class="right">${formatINR(fyExpenses)}</th><th class="right">${formatINR(fyIncome - fyExpenses)}</th></tr></table>
        <p class="muted">For your ITR (income from house property). Check with your tax adviser; standard deduction and municipal taxes are not applied here.</p>
      </body></html>`;
      await sharePdf(await htmlToPdf(html), 'Income report');
    } finally {
      setExporting(false);
    }
  }

  const occupied = properties.filter((p) => p.status !== 'vacant').length;
  const occupancy = properties.length ? Math.round((occupied / properties.length) * 100) : 0;
  const live = tenancies.filter((t) => ['active', 'notice_given', 'settlement'].includes(t.status));

  const allCharges = tenancies.flatMap((t) => t.charges);
  const allPayments = tenancies.flatMap((t) => t.payments);
  const months = monthly(allCharges, allPayments, 6);
  const thisMonth = months[months.length - 1];

  const d = today();
  const overdue = live
    .map((t) => ({
      t,
      amount: allocate(t.charges, t.payments, d)
        .filter((c) => c.due_date < d)
        .reduce((s, c) => s + c.outstanding, 0),
    }))
    .filter((x) => x.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  // net income for the current Indian financial year (Apr–Mar)
  const fy = financialYear(d);
  const fyIncome = allPayments.filter((p) => p.status === 'confirmed' && financialYear(p.paid_on) === fy).reduce((s, p) => s + p.amount, 0);
  const fyExpenses = expenses.filter((e) => financialYear(e.spent_on) === fy).reduce((s, e) => s + e.amount, 0);

  const openIssues =issues.filter((i) => !['resolved', 'closed'].includes(i.status));
  const resolved = issues.filter((i) => i.resolved_at);
  const avgDays = resolved.length
    ? resolved.reduce((s, i) => s + (Date.parse(i.resolved_at!) - Date.parse(i.created_at)), 0) / resolved.length / 86_400_000
    : null;

  // income by property type over the 6 months shown
  const byType = new Map<string, number>();
  for (const t of tenancies) {
    const prop = properties.find((p) => p.id === t.property_id);
    if (!prop) continue;
    const got = t.payments
      .filter((p) => p.status === 'confirmed' && p.paid_on.slice(0, 7) >= months[0].month)
      .reduce((s, p) => s + p.amount, 0);
    byType.set(prop.type, (byType.get(prop.type) ?? 0) + got);
  }

  return (
    <Screen edges={[]}>
      <Text variant="titleLarge">Namaste{profile?.name ? `, ${profile.name.split(' ')[0]}` : ''}</Text>
      <View style={styles.row}>
        <Stat label="Occupancy" value={`${occupancy}%`} sub={`${occupied} of ${properties.length}`} />
        <Stat label="Collected this month" value={formatINR(thisMonth.collected)} sub={`of ${formatINR(thisMonth.due)} due`} />
      </View>
      <View style={styles.row}>
        <Stat label="Overdue" value={formatINR(overdue.reduce((s, x) => s + x.amount, 0))} sub={`${overdue.length} tenants`} />
        <Stat
          label="Open issues"
          value={String(openIssues.length)}
          sub={avgDays != null ? `avg fix ${avgDays.toFixed(1)} days` : 'none resolved yet'}
        />
      </View>

      <Card mode="outlined">
        <Card.Title title={`Net income ${fy}`} subtitle="Rent received minus expenses you logged" />
        <Card.Content style={styles.gap}>
          <View style={styles.line}>
            <Text>Received</Text>
            <Text>{formatINR(fyIncome)}</Text>
          </View>
          <View style={styles.line}>
            <Text>Expenses</Text>
            <Text>− {formatINR(fyExpenses)}</Text>
          </View>
          <View style={styles.line}>
            <Text variant="titleMedium">Net</Text>
            <Text variant="titleMedium" style={styles.value}>
              {formatINR(fyIncome - fyExpenses)}
            </Text>
          </View>
        </Card.Content>
        <Card.Actions>
          <Button onPress={exportReport} loading={exporting}>
            Export income report (PDF)
          </Button>
        </Card.Actions>
      </Card>

      {properties.length === 0 ? (
        <Card mode="outlined">
          <Card.Content style={styles.gap}>
            <Text variant="titleMedium">Add your first property</Text>
            <Text variant="bodyMedium">Flats, shops, godowns, parking, land: anything you rent out.</Text>
          </Card.Content>
          <Card.Actions>
            <Button mode="contained" onPress={() => router.push('/properties/new')}>
              Add property
            </Button>
          </Card.Actions>
        </Card>
      ) : (
        <>
          <Card mode="outlined">
            <Card.Title title="Due vs collected" subtitle="Last 6 months, excluding deposits" />
            <Card.Content>
              <MonthTable rows={months} dueLabel="Due" paidLabel="Collected" />
            </Card.Content>
          </Card>

          {overdue.length > 0 && (
            <Card mode="outlined">
              <Card.Title title="Overdue by tenant" />
              {overdue.map(({ t, amount }) => (
                <List.Item
                  key={t.id}
                  title={t.tenant?.name ?? t.invite_contact}
                  description={t.properties.title}
                  right={() => <Text style={styles.overdue}>{formatINR(amount)}</Text>}
                  onPress={() => router.push(`/properties/tenancy/${t.id}`)}
                />
              ))}
            </Card>
          )}

          {byType.size > 0 && (
            <Card mode="outlined">
              <Card.Title title="Income by property type" subtitle="Last 6 months" />
              {[...byType.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([type, amt]) => (
                  <List.Item key={type} title={propertyTypeLabel(type)} right={() => <Text>{formatINR(amt)}</Text>} />
                ))}
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card mode="contained" style={styles.stat}>
      <Card.Content>
        <Text variant="labelMedium">{label}</Text>
        <Text variant="titleLarge" style={styles.value}>
          {value}
        </Text>
        {sub && <Text variant="bodySmall">{sub}</Text>}
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12 },
  stat: { flex: 1 },
  value: { fontWeight: '700', marginTop: 4 },
  gap: { gap: 4 },
  overdue: { color: '#8A2A17', alignSelf: 'center' },
  line: { flexDirection: 'row', justifyContent: 'space-between' },
});
