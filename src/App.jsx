import React, { useState, useEffect, useMemo } from 'react';
import {
  Search, ArrowLeft, PlusCircle, CheckCircle2, Send,
  UserPlus, Calculator, Wallet, History, Lock, LogOut, RefreshCw
} from 'lucide-react';
import { supabase } from './lib/supabase';

const VIEWER_PIN = '1122'; // Father / Village View
const ADMIN_PIN = '9988';  // Admin / Bill Creator View

const formatCurrency = (num) => {
  const abs = Math.abs(Math.round(Number(num) || 0));
  return 'Rs. ' + abs.toLocaleString('en-PK');
};

export default function App() {
  const [role, setRole] = useState(() => localStorage.getItem('khata_role') || 'locked');
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  const [customers, setCustomers] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const [tab, setTab] = useState('list'); // 'list' | 'new-bill' | 'new-customer'
  const [selectedCustomerId, setSelectedCustomerId] = useState(null);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('all'); // 'all' | 'due' | 'advance'

  // Payment Modal
  const [showPayModal, setShowPayModal] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payNote, setPayNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // New Bill Form
  const [billCustomerId, setBillCustomerId] = useState('');
  const [billingMode, setBillingMode] = useState('hours');
  const [startVal, setStartVal] = useState('');
  const [endVal, setEndVal] = useState('');
  const [rateVal, setRateVal] = useState('1200');
  const [billRemarks, setBillRemarks] = useState('');

  // New Customer Form
  const [newName, setNewName] = useState('');
  const [newUrdu, setNewUrdu] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newMode, setNewMode] = useState('hours');
  const [newRate, setNewRate] = useState('1200');
  const [newOpening, setNewOpening] = useState('0');

  const loadData = async () => {
    setSyncing(true);
    const [{ data: custData }, { data: txData }] = await Promise.all([
      supabase.from('customers').select('*').order('name', { ascending: true }),
      supabase
        .from('transactions')
        .select('*')
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false }),
    ]);

    if (custData) {
      setCustomers(custData);
      if (!billCustomerId && custData.length > 0) {
        setBillCustomerId(custData[0].id);
        setBillingMode(custData[0].billing_mode || 'hours');
        setRateVal(String(custData[0].rate || 1200));
      }
    }
    if (txData) setTransactions(txData);
    setLoading(false);
    setSyncing(false);
  };

  useEffect(() => {
    loadData();
    const channel = supabase
      .channel('khata-realtime-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'customers' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, loadData)
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const enrichedCustomers = useMemo(() => {
    return customers.map((c) => {
      const custTx = transactions.filter((t) => t.customer_id === c.id);
      const txSum = custTx.reduce((acc, t) => acc + Number(t.amount || 0), 0);
      const currentBalance = Number(c.opening_balance || 0) + txSum;
      return {
        ...c,
        currentBalance,
        history: custTx,
      };
    });
  }, [customers, transactions]);

  const totals = useMemo(() => {
    let totalReceivable = 0;
    let totalAdvance = 0;
    enrichedCustomers.forEach((c) => {
      if (c.currentBalance > 0) totalReceivable += c.currentBalance;
      if (c.currentBalance < 0) totalAdvance += Math.abs(c.currentBalance);
    });
    return { totalReceivable, totalAdvance };
  }, [enrichedCustomers]);

  const filteredCustomers = useMemo(() => {
    return enrichedCustomers.filter((c) => {
      const matchesSearch =
        c.name.toLowerCase().includes(search.toLowerCase()) ||
        (c.urdu_name && c.urdu_name.includes(search));
      if (!matchesSearch) return false;
      if (filterType === 'due') return c.currentBalance > 0;
      if (filterType === 'advance') return c.currentBalance < 0;
      return true;
    });
  }, [enrichedCustomers, search, filterType]);

  const selectedCustomer = useMemo(
    () => enrichedCustomers.find((c) => c.id === selectedCustomerId) || null,
    [enrichedCustomers, selectedCustomerId]
  );

  const handleUnlock = (e) => {
    e.preventDefault();
    if (pinInput === VIEWER_PIN) {
      setRole('viewer');
      localStorage.setItem('khata_role', 'viewer');
      setPinError('');
    } else if (pinInput === ADMIN_PIN) {
      setRole('admin');
      localStorage.setItem('khata_role', 'admin');
      setPinError('');
    } else {
      setPinError('Incorrect PIN. Try again.');
    }
    setPinInput('');
  };

  const handleLogout = () => {
    setRole('locked');
    localStorage.removeItem('khata_role');
    setSelectedCustomerId(null);
    setTab('list');
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    if (!selectedCustomer || !payAmount || Number(payAmount) <= 0) return;
    setSubmitting(true);
    await supabase.from('transactions').insert({
      customer_id: selectedCustomer.id,
      entry_type: 'PAYMENT',
      amount: -Math.abs(Number(payAmount)),
      remarks: payNote.trim() || 'Cash received',
      created_by: role === 'viewer' ? 'Village' : 'Admin',
    });
    setSubmitting(false);
    setShowPayModal(false);
    setPayAmount('');
    setPayNote('');
    loadData();
  };

  const consumed = Math.max(0, (Number(endVal) || 0) - (Number(startVal) || 0));
  const calculatedBill = Math.round(consumed * (Number(rateVal) || 0));

  const handleSaveBill = async (e) => {
    e.preventDefault();
    if (!billCustomerId || consumed <= 0) return;
    setSubmitting(true);
    await supabase.from('transactions').insert({
      customer_id: billCustomerId,
      entry_type: 'BILL',
      billing_mode: billingMode,
      start_reading: Number(startVal),
      end_reading: Number(endVal),
      consumed,
      rate: Number(rateVal),
      amount: calculatedBill,
      remarks: billRemarks.trim() || `${consumed} ${billingMode} @ Rs.${rateVal}`,
      created_by: 'Admin',
    });
    setSubmitting(false);
    setStartVal('');
    setEndVal('');
    setBillRemarks('');
    setSelectedCustomerId(billCustomerId);
    setTab('list');
    loadData();
  };

  const handleAddCustomer = async (e) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setSubmitting(true);
    const { data } = await supabase
      .from('customers')
      .insert({
        name: newName.trim(),
        urdu_name: newUrdu.trim() || null,
        phone: newPhone.trim() || null,
        billing_mode: newMode,
        rate: Number(newRate) || 1200,
        opening_balance: Number(newOpening) || 0,
      })
      .select()
      .single();

    setSubmitting(false);
    setNewName('');
    setNewUrdu('');
    setNewPhone('');
    setNewOpening('0');
    if (data && !billCustomerId) setBillCustomerId(data.id);
    setTab('list');
    loadData();
  };

  const openWhatsAppSlip = (cust) => {
    const statusLine =
      cust.currentBalance > 0
        ? `Total Baqaya (Due): *${formatCurrency(cust.currentBalance)}*`
        : cust.currentBalance < 0
        ? `Total Advance (Jama): *${formatCurrency(cust.currentBalance)}*`
        : `Account Clear: *Rs. 0*`;

    const lastBill = cust.history.find((h) => h.entry_type === 'BILL');
    const billLine = lastBill
      ? `\nLast Bill: ${lastBill.consumed} ${lastBill.billing_mode} = ${formatCurrency(lastBill.amount)} (${lastBill.entry_date})`
      : '';

    const msg = `Assalam-o-Alaikum *${cust.name}*,\nWater Khata Update:${billLine}\n${statusLine}\nShukriya.`;
    let cleanPhone = (cust.phone || '').replace(/\D/g, '');
    if (cleanPhone.startsWith('03')) cleanPhone = '92' + cleanPhone.slice(1);
    const url = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank');
  };

  if (role === 'locked') {
    return (
      <div className="min-h-screen bg-emerald-950 flex items-center justify-center p-4">
        <form onSubmit={handleUnlock} className="bg-white w-full max-w-sm rounded-3xl p-7 shadow-2xl text-center">
          <div className="w-16 h-16 bg-emerald-100 text-emerald-700 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <Lock className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900">Tubewell Khata</h1>
          <p className="text-slate-500 text-sm mt-1">Enter 4-Digit PIN to Open</p>

          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="••••"
            className="mt-6 w-full text-center text-3xl tracking-[0.6em] font-bold py-4 border-2 border-slate-200 rounded-2xl focus:border-emerald-600 focus:outline-none"
            autoFocus
          />
          {pinError && <p className="text-red-600 text-sm font-semibold mt-2">{pinError}</p>}

          <button
            type="submit"
            className="mt-5 w-full bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-lg py-4 rounded-2xl shadow-lg transition"
          >
            Open Khata
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 pb-24 max-w-lg mx-auto shadow-xl">
      {/* Header */}
      <header className="bg-emerald-800 text-white px-4 pt-5 pb-4 sticky top-0 z-20 shadow-md">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight flex items-center gap-2">
              Tubewell Khata
              <span className="text-xs font-semibold bg-emerald-950/60 px-2.5 py-0.5 rounded-full">
                {role === 'admin' ? 'Admin' : 'Village View'}
              </span>
            </h1>
            <p className="text-emerald-200 text-xs mt-0.5">
              {syncing ? 'Syncing live...' : 'Real-time sync active'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={loadData} className="p-2 bg-emerald-700/70 rounded-xl" title="Refresh">
              <RefreshCw className={`w-5 h-5 ${syncing ? 'animate-spin' : ''}`} />
            </button>
            <button onClick={handleLogout} className="p-2 bg-emerald-700/70 rounded-xl" title="Lock">
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>

        {!selectedCustomer && tab === 'list' && (
          <div className="grid grid-cols-2 gap-2.5 mt-4">
            <div className="bg-white/10 backdrop-blur rounded-2xl p-3">
              <p className="text-emerald-200 text-xs font-medium">Total Baqaya (Due)</p>
              <p className="text-lg font-extrabold text-white mt-0.5">{formatCurrency(totals.totalReceivable)}</p>
            </div>
            <div className="bg-white/10 backdrop-blur rounded-2xl p-3">
              <p className="text-emerald-200 text-xs font-medium">Total Advance (Jama)</p>
              <p className="text-lg font-extrabold text-emerald-300 mt-0.5">{formatCurrency(totals.totalAdvance)}</p>
            </div>
          </div>
        )}
      </header>

      {/* SCREEN 1: CUSTOMER LEDGER / FULL HISTORY */}
      {selectedCustomer ? (
        <div className="p-4">
          <button
            onClick={() => setSelectedCustomerId(null)}
            className="flex items-center gap-2 text-emerald-800 font-bold text-base mb-3 py-1"
          >
            <ArrowLeft className="w-5 h-5" /> Back to List
          </button>

          <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200">
            <div className="flex justify-between items-start">
              <div>
                <h2 className="text-2xl font-extrabold text-slate-900">{selectedCustomer.name}</h2>
                {selectedCustomer.urdu_name && (
                  <p className="text-lg text-slate-600 font-semibold mt-0.5">{selectedCustomer.urdu_name}</p>
                )}
                <p className="text-xs text-slate-400 mt-1">
                  Default Rate: Rs. {selectedCustomer.rate} / {selectedCustomer.billing_mode === 'units' ? 'Unit' : 'Hour'}
                </p>
              </div>
              <div className="text-right">
                <span
                  className={`inline-block text-xs font-bold px-3 py-1 rounded-full ${
                    selectedCustomer.currentBalance > 0
                      ? 'bg-red-100 text-red-700'
                      : selectedCustomer.currentBalance < 0
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {selectedCustomer.currentBalance > 0
                    ? 'بقایا / DUE'
                    : selectedCustomer.currentBalance < 0
                    ? 'جمع / ADVANCE'
                    : 'CLEAR'}
                </span>
                <p
                  className={`text-2xl font-black mt-1 ${
                    selectedCustomer.currentBalance > 0
                      ? 'text-red-600'
                      : selectedCustomer.currentBalance < 0
                      ? 'text-emerald-600'
                      : 'text-slate-700'
                  }`}
                >
                  {formatCurrency(selectedCustomer.currentBalance)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 mt-5">
              <button
                onClick={() => setShowPayModal(true)}
                className="flex items-center justify-center gap-2 bg-emerald-700 hover:bg-emerald-800 text-white font-bold py-3.5 px-3 rounded-2xl shadow text-sm"
              >
                <Wallet className="w-5 h-5" /> Receive Cash
              </button>
              <button
                onClick={() => openWhatsAppSlip(selectedCustomer)}
                className="flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 text-white font-bold py-3.5 px-3 rounded-2xl shadow text-sm"
              >
                <Send className="w-5 h-5" /> WhatsApp Slip
              </button>
            </div>
          </div>

          <h3 className="font-extrabold text-slate-700 text-base mt-6 mb-3 flex items-center gap-2">
            <History className="w-5 h-5 text-emerald-700" /> Complete History
          </h3>

          <div className="space-y-2.5">
            {selectedCustomer.history.map((item) => {
              const isBill = item.entry_type === 'BILL';
              return (
                <div
                  key={item.id}
                  className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 flex justify-between items-center"
                >
                  <div>
                    <span
                      className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                        isBill ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {isBill ? 'BILL' : 'PAYMENT RECEIVED'}
                    </span>
                    <p className="font-bold text-slate-800 text-sm mt-1.5">
                      {isBill
                        ? `${item.consumed} ${item.billing_mode === 'units' ? 'Units' : 'Hrs'} (${item.start_reading} → ${item.end_reading})`
                        : item.remarks || 'Cash Received'}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {item.entry_date} • By {item.created_by}
                    </p>
                  </div>
                  <p className={`text-lg font-extrabold ${isBill ? 'text-red-600' : 'text-emerald-600'}`}>
                    {isBill ? '+' : '-'} {formatCurrency(item.amount)}
                  </p>
                </div>
              );
            })}

            {Number(selectedCustomer.opening_balance) !== 0 && (
              <div className="bg-slate-200/70 rounded-2xl p-4 flex justify-between items-center">
                <div>
                  <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-slate-300 text-slate-700">
                    OPENING BALANCE
                  </span>
                  <p className="text-xs text-slate-600 mt-1">Initial balance when account was created</p>
                </div>
                <p className="text-base font-extrabold text-slate-800">
                  {selectedCustomer.opening_balance < 0 ? 'Adv ' : ''}
                  {formatCurrency(selectedCustomer.opening_balance)}
                </p>
              </div>
            )}

            {selectedCustomer.history.length === 0 && Number(selectedCustomer.opening_balance) === 0 && (
              <p className="text-center text-slate-400 text-sm py-8">No bills or payments recorded yet.</p>
            )}
          </div>
        </div>
      ) : tab === 'new-bill' && role === 'admin' ? (
        /* SCREEN 2: NEW BILL GENERATOR */
        <form onSubmit={handleSaveBill} className="p-4 space-y-4">
          <h2 className="text-xl font-extrabold text-slate-900 flex items-center gap-2">
            <Calculator className="w-6 h-6 text-emerald-700" /> Generate New Bill
          </h2>

          {customers.length === 0 ? (
            <div className="bg-white rounded-3xl p-6 text-center space-y-3 border border-slate-200">
              <p className="text-slate-600 font-semibold">Add a customer first before creating a bill.</p>
              <button
                type="button"
                onClick={() => setTab('new-customer')}
                className="bg-emerald-700 text-white font-bold px-5 py-3 rounded-2xl"
              >
                + Add First Customer
              </button>
            </div>
          ) : (
            <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Select Customer</label>
                <select
                  value={billCustomerId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setBillCustomerId(id);
                    const found = customers.find((c) => c.id === id);
                    if (found) {
                      setBillingMode(found.billing_mode || 'hours');
                      setRateVal(String(found.rate || 1200));
                    }
                  }}
                  className="w-full p-3.5 rounded-2xl border-2 border-slate-200 font-bold text-base bg-white"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.urdu_name ? `(${c.urdu_name})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1.5 rounded-2xl">
                <button
                  type="button"
                  onClick={() => setBillingMode('hours')}
                  className={`py-2.5 rounded-xl font-bold text-sm transition ${
                    billingMode === 'hours' ? 'bg-emerald-700 text-white shadow' : 'text-slate-600'
                  }`}
                >
                  By Hours
                </button>
                <button
                  type="button"
                  onClick={() => setBillingMode('units')}
                  className={`py-2.5 rounded-xl font-bold text-sm transition ${
                    billingMode === 'units' ? 'bg-emerald-700 text-white shadow' : 'text-slate-600'
                  }`}
                >
                  By Meter Units
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">
                    Start {billingMode === 'units' ? 'Unit' : 'Hour'}
                  </label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={startVal}
                    onChange={(e) => setStartVal(e.target.value)}
                    placeholder="0"
                    className="w-full p-3.5 rounded-2xl border-2 border-slate-200 font-bold text-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">
                    End {billingMode === 'units' ? 'Unit' : 'Hour'}
                  </label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={endVal}
                    onChange={(e) => setEndVal(e.target.value)}
                    placeholder="0"
                    className="w-full p-3.5 rounded-2xl border-2 border-slate-200 font-bold text-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Rate per {billingMode === 'units' ? 'Unit' : 'Hour'} (PKR)</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={rateVal}
                  onChange={(e) => setRateVal(e.target.value)}
                  className="w-full p-3 rounded-2xl border-2 border-slate-200 font-bold text-base"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Remarks (Optional)</label>
                <input
                  type="text"
                  value={billRemarks}
                  onChange={(e) => setBillRemarks(e.target.value)}
                  placeholder="Optional note"
                  className="w-full p-3 rounded-2xl border-2 border-slate-200 text-sm"
                />
              </div>

              <div className="bg-emerald-50 border-2 border-emerald-200 rounded-2xl p-4 flex justify-between items-center">
                <div>
                  <p className="text-xs font-bold text-emerald-800">
                    Consumed: {consumed.toFixed(2)} {billingMode}
                  </p>
                  <p className="text-xs text-emerald-600">Updates all devices immediately</p>
                </div>
                <p className="text-2xl font-black text-emerald-900">{formatCurrency(calculatedBill)}</p>
              </div>

              <button
                type="submit"
                disabled={submitting || consumed <= 0}
                className="w-full bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white font-extrabold text-lg py-4 rounded-2xl shadow-lg transition"
              >
                {submitting ? 'Saving...' : 'Save & Sync Bill'}
              </button>
            </div>
          )}
        </form>
      ) : tab === 'new-customer' && role === 'admin' ? (
        /* SCREEN 3: ADD NEW CUSTOMER */
        <form onSubmit={handleAddCustomer} className="p-4 space-y-4">
          <h2 className="text-xl font-extrabold text-slate-900 flex items-center gap-2">
            <UserPlus className="w-6 h-6 text-emerald-700" /> Add Customer
          </h2>
          <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200 space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">Customer Name (English) *</label>
              <input
                type="text"
                required
                placeholder="e.g. Muhammad Ali"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="w-full p-3.5 rounded-2xl border-2 border-slate-200 font-bold"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">Urdu Name (Optional)</label>
              <input
                type="text"
                placeholder="اردو نام"
                value={newUrdu}
                onChange={(e) => setNewUrdu(e.target.value)}
                className="w-full p-3.5 rounded-2xl border-2 border-slate-200 font-bold"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">WhatsApp Number (Optional)</label>
              <input
                type="tel"
                placeholder="03001234567"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                className="w-full p-3.5 rounded-2xl border-2 border-slate-200"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Billing Type</label>
                <select
                  value={newMode}
                  onChange={(e) => setNewMode(e.target.value)}
                  className="w-full p-3.5 rounded-2xl border-2 border-slate-200 font-bold bg-white"
                >
                  <option value="hours">By Hours</option>
                  <option value="units">By Meter Units</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Default Rate (PKR)</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={newRate}
                  onChange={(e) => setNewRate(e.target.value)}
                  className="w-full p-3.5 rounded-2xl border-2 border-slate-200 font-bold"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">
                Opening Balance (Use minus e.g. -500 for Advance)
              </label>
              <input
                type="number"
                step="any"
                value={newOpening}
                onChange={(e) => setNewOpening(e.target.value)}
                className="w-full p-3.5 rounded-2xl border-2 border-slate-200 font-bold"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-emerald-700 text-white font-extrabold text-lg py-4 rounded-2xl shadow-lg"
            >
              {submitting ? 'Saving...' : 'Save Customer'}
            </button>
          </div>
        </form>
      ) : (
        /* SCREEN 0: MAIN CUSTOMER LIST */
        <div className="p-4">
          <div className="relative">
            <Search className="w-5 h-5 text-slate-400 absolute left-4 top-4" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name / نام تلاش کریں..."
              className="w-full pl-12 pr-4 py-3.5 bg-white rounded-2xl border-2 border-slate-200 font-semibold text-base focus:border-emerald-600 focus:outline-none shadow-sm"
            />
          </div>

          <div className="flex gap-2 mt-3">
            {[
              { id: 'all', label: `All (${enrichedCustomers.length})` },
              { id: 'due', label: 'Baqaya / Due' },
              { id: 'advance', label: 'Advance / Jama' },
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setFilterType(f.id)}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition ${
                  filterType === f.id
                    ? 'bg-emerald-800 text-white shadow'
                    : 'bg-white text-slate-600 border border-slate-200'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {loading ? (
            <p className="text-center text-slate-500 py-12 font-semibold">Loading Khata...</p>
          ) : enrichedCustomers.length === 0 ? (
            <div className="bg-white rounded-3xl p-8 text-center mt-6 border border-slate-200 space-y-3">
              <p className="text-lg font-extrabold text-slate-800">Your Khata is Empty</p>
              <p className="text-sm text-slate-500">
                {role === 'admin'
                  ? 'Tap "+ Customer" below to add your first customer.'
                  : 'Ask Admin to add customers to get started.'}
              </p>
              {role === 'admin' && (
                <button
                  onClick={() => setTab('new-customer')}
                  className="bg-emerald-700 text-white font-bold px-5 py-3 rounded-2xl"
                >
                  + Add First Customer
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5 mt-4">
              {filteredCustomers.map((cust) => {
                const isDue = cust.currentBalance > 0;
                const isAdv = cust.currentBalance < 0;
                return (
                  <button
                    key={cust.id}
                    onClick={() => setSelectedCustomerId(cust.id)}
                    className="w-full text-left bg-white hover:bg-emerald-50/40 transition rounded-2xl p-4 shadow-sm border border-slate-200 flex items-center justify-between"
                  >
                    <div>
                      <p className="text-lg font-extrabold text-slate-900">{cust.name}</p>
                      {cust.urdu_name && (
                        <p className="text-sm font-semibold text-slate-500">{cust.urdu_name}</p>
                      )}
                    </div>
                    <div className="text-right">
                      <span
                        className={`inline-block text-[11px] font-extrabold px-2.5 py-0.5 rounded-full ${
                          isDue
                            ? 'bg-red-100 text-red-700'
                            : isAdv
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {isDue ? 'بقایا / DUE' : isAdv ? 'جمع / ADVANCE' : 'CLEAR'}
                      </span>
                      <p
                        className={`text-lg font-black mt-0.5 ${
                          isDue ? 'text-red-600' : isAdv ? 'text-emerald-600' : 'text-slate-600'
                        }`}
                      >
                        {formatCurrency(cust.currentBalance)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Receive Cash Modal */}
      {showPayModal && selectedCustomer && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-end sm:items-center justify-center p-4">
          <form
            onSubmit={handleRecordPayment}
            className="bg-white w-full max-w-md rounded-3xl p-6 shadow-2xl space-y-4"
          >
            <h3 className="text-xl font-extrabold text-slate-900">
              Receive Cash — {selectedCustomer.name}
            </h3>
            <p className="text-sm text-slate-500">
              Current Balance:{' '}
              <strong className="text-slate-800">{formatCurrency(selectedCustomer.currentBalance)}</strong>
            </p>
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">Amount Received (PKR) *</label>
              <input
                type="number"
                required
                min="1"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                placeholder="0"
                className="w-full p-4 rounded-2xl border-2 border-emerald-500 font-black text-2xl focus:outline-none"
                autoFocus
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">Note (Optional)</label>
              <input
                type="text"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
                placeholder="e.g. Cash paid"
                className="w-full p-3 rounded-2xl border-2 border-slate-200 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowPayModal(false)}
                className="py-3.5 rounded-2xl font-bold bg-slate-100 text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="py-3.5 rounded-2xl font-extrabold bg-emerald-700 text-white shadow-lg flex items-center justify-center gap-2"
              >
                <CheckCircle2 className="w-5 h-5" /> {submitting ? 'Saving...' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Bottom Navigation */}
      {role === 'admin' && (
        <nav className="fixed bottom-0 left-0 right-0 max-w-lg mx-auto bg-white border-t border-slate-200 grid grid-cols-3 py-2 px-2 z-30">
          <button
            onClick={() => {
              setSelectedCustomerId(null);
              setTab('list');
            }}
            className={`flex flex-col items-center py-1.5 rounded-xl text-xs font-bold ${
              tab === 'list' ? 'text-emerald-700 bg-emerald-50' : 'text-slate-500'
            }`}
          >
            <History className="w-5 h-5 mb-0.5" /> Khata List
          </button>
          <button
            onClick={() => {
              setSelectedCustomerId(null);
              setTab('new-bill');
            }}
            className={`flex flex-col items-center py-1.5 rounded-xl text-xs font-bold ${
              tab === 'new-bill' ? 'text-emerald-700 bg-emerald-50' : 'text-slate-500'
            }`}
          >
            <PlusCircle className="w-5 h-5 mb-0.5" /> + New Bill
          </button>
          <button
            onClick={() => {
              setSelectedCustomerId(null);
              setTab('new-customer');
            }}
            className={`flex flex-col items-center py-1.5 rounded-xl text-xs font-bold ${
              tab === 'new-customer' ? 'text-emerald-700 bg-emerald-50' : 'text-slate-500'
            }`}
          >
            <UserPlus className="w-5 h-5 mb-0.5" /> + Customer
          </button>
        </nav>
      )}
    </div>
  );
}