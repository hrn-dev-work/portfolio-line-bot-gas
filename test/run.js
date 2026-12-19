// GASのコード（src/*.gs）をそのまま読み込み、シート・HTTP・キャッシュに触らない関数をテストする。
// 実行：npm test
// LINEには送らない。受信イベントは sample/events.json の作り物を使う。
// 期待値は手で書いた値をそのまま書く（本体と同じ計算で作らない）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ctxVm = { module: { exports: {} }, console };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src', 'SampleData.gs'), 'utf8'), ctxVm);
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src', 'Logic.gs'), 'utf8'), ctxVm);
const f = ctxVm.module.exports;
const events = require('../sample/events.json');
// vm の中で作られた配列は別の世界の Array なので、比べるときは JSON で作り直す
const plain = (x) => JSON.parse(JSON.stringify(x));

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (e) {
    console.error('  NG  ' + name + '\n' + e.stack);
    process.exitCode = 1;
  }
}

// 2026-12-20（日）10:00（日本時間）。火曜定休
const SUNDAY_10AM = new Date('2026-12-20T01:00:00Z');

function makeCtx(overrides) {
  return Object.assign(
    {
      settings: f.parseSettings([]),
      menu: f.parseMenu(ctxVm.SAMPLE_MENU.slice(1)),
      faqs: f.parseFaq(ctxVm.SAMPLE_FAQ.slice(1)),
      reservations: [],
      state: null,
      now: SUNDAY_10AM,
    },
    overrides,
  );
}

function textEvent(text) {
  return Object.assign({}, events.text, { message: { id: '1', type: 'text', text } });
}

function postbackEvent(data) {
  return Object.assign({}, events.postback, { postback: { data } });
}

function quickLabels(message) {
  return plain(message.quickReply.items).map((item) => item.action.label);
}

function booked(date, time, count) {
  return Array.from({ length: count }, (_, i) => ({
    number: 'R-x-' + i,
    date,
    time,
    people: 2,
    status: '受付',
  }));
}

// ---------- 日付と時刻 ----------

test('UTCで前の日の16時のとき、日本時間では次の日の1時になる', () => {
  const jst = f.toJst(new Date('2026-12-31T16:00:00Z'));

  assert.deepStrictEqual(plain(jst), { date: '2027-01-01', minutes: 60, weekday: 5 });
});

test('年末に1日足すとき、次の年の1月1日になる', () => {
  assert.strictEqual(f.addDays('2026-12-31', 1), '2027-01-01');
});

test('日付を表示用にするとき、「12/21（月）」の形になる', () => {
  assert.strictEqual(f.formatDateLabel('2026-12-21'), '12/21（月）');
});

// ---------- 設定シート ----------

test('設定シートが空のとき、火曜定休・7日先まで・1枠3組になる', () => {
  const settings = f.parseSettings([]);

  assert.deepStrictEqual(plain(settings.closedWeekdays), [2]);
  assert.strictEqual(settings.daysAhead, 7);
  assert.strictEqual(settings.capacityPerSlot, 3);
});

test('定休日が「月曜、木曜日」のとき、1と4になる', () => {
  const settings = f.parseSettings([['定休日', '月曜、木曜日']]);

  assert.deepStrictEqual(plain(settings.closedWeekdays), [1, 4]);
});

test('予約の時間が「9:00、13:30」のとき、0をそろえて 09:00 と 13:30 になる', () => {
  const settings = f.parseSettings([['予約の時間', '9:00、13:30']]);

  assert.deepStrictEqual(plain(settings.timeSlots), ['09:00', '13:30']);
});

test('人数の上限が11のとき、ボタンに収まる10に抑える', () => {
  const settings = f.parseSettings([['LINEで受ける人数の上限', 11]]);

  assert.strictEqual(settings.maxPeople, 10);
});

// ---------- メニュー・FAQ ----------

test('「メニュー」と送られたとき、カテゴリごとのメニューを返す', () => {
  const reply = f.buildReply(textEvent('メニュー'), makeCtx());

  const text = reply.messages[0].text;
  assert.match(text, /^【カフェ〇〇（架空） メニュー】/);
  assert.match(text, /■ ドリンク\n・ブレンドコーヒー … 480円（おかわり半額）/);
  assert.match(text, /・季節のキッシュプレート … 1,280円（11:00〜14:00）/);
});

test('全角の「ＭＥＮＵ」と送られたとき、メニューを返す', () => {
  const reply = f.buildReply(textEvent('ＭＥＮＵ'), makeCtx());

  assert.match(reply.messages[0].text, /メニュー】/);
});

test('メニューが0件のとき、準備中と返す', () => {
  const reply = f.buildReply(textEvent('メニュー'), makeCtx({ menu: [] }));

  assert.strictEqual(reply.messages[0].text, 'ただいまメニューを準備中です。');
});

test('「駐車場ってありますか」と送られたとき、駐車場のFAQの答えを返す', () => {
  const reply = f.buildReply(textEvent('駐車場ってありますか'), makeCtx());

  assert.strictEqual(
    reply.messages[0].text,
    'お店の駐車場はありません。近くのコインパーキングをご利用ください。',
  );
});

test('「WiFi」と大文字で送られたとき、Wi-FiのFAQの答えを返す', () => {
  const reply = f.buildReply(textEvent('WiFiありますか'), makeCtx());

  assert.match(reply.messages[0].text, /^無料Wi-Fiがあります/);
});

test('「予約を変更したい」と送られたとき、予約を始めずに変更のFAQを返す', () => {
  const reply = f.buildReply(textEvent('予約を変更したい'), makeCtx());

  assert.strictEqual(
    reply.messages[0].text,
    '予約番号を添えて、このトークでお知らせください。スタッフが確認してお返事します。',
  );
  assert.strictEqual(reply.state, null);
});

test('2つのFAQのキーワードに当たるとき、当たった文字数が多いほうを返す', () => {
  // 「定休日」（3文字）と「休み」（2文字）は定休日のFAQ、「何時」（2文字）は営業時間のFAQ
  const faq = f.findFaq('定休日のお休みは何時から', makeCtx().faqs);

  assert.strictEqual(faq.question, '定休日は？');
});

test('「よくある質問」と送られたとき、質問をボタンで並べる', () => {
  const reply = f.buildReply(textEvent('よくある質問'), makeCtx());

  assert.deepStrictEqual(quickLabels(reply.messages[0]).slice(0, 2), [
    '営業時間は？',
    '定休日は？',
  ]);
});

test('FAQにもメニューにも当たらないとき、スタッフに引き継ぐ返事と、伏せ字にした問い合わせを返す', () => {
  const reply = f.buildReply(textEvent('貸切の相談です。090-0000-1234 に電話ください'), makeCtx());

  assert.match(reply.messages[0].text, /スタッフから折り返しご連絡します/);
  assert.deepStrictEqual(plain(reply.inquiry), { text: '貸切の相談です。*** に電話ください' });
});

// ---------- 予約の枠 ----------

test('日曜10時のとき、7日先までのうち火曜を除いた7日を出す', () => {
  const ctx = makeCtx();

  const dates = f.listAvailableDates(ctx.now, ctx.settings, []);

  assert.deepStrictEqual(plain(dates), [
    '2026-12-20',
    '2026-12-21',
    '2026-12-23',
    '2026-12-24',
    '2026-12-25',
    '2026-12-26',
    '2026-12-27',
  ]);
});

test('当日の14:40のとき、30分後（15:10）より先の 17:00 以降だけ出す', () => {
  const ctx = makeCtx({ now: new Date('2026-12-20T05:40:00Z') });

  const times = f.listAvailableTimes('2026-12-20', ctx.now, ctx.settings, []);

  assert.deepStrictEqual(plain(times), ['17:00', '18:00']);
});

test('当日の14:30ちょうどのとき、30分後ちょうどの 15:00 は選べる', () => {
  const ctx = makeCtx({ now: new Date('2026-12-20T05:30:00Z') });

  const times = f.listAvailableTimes('2026-12-20', ctx.now, ctx.settings, []);

  assert.strictEqual(times[0], '15:00');
});

test('当日の受付が終わった18時のとき、今日は日付の候補に出さない', () => {
  const ctx = makeCtx({ now: new Date('2026-12-20T09:00:00Z') });

  const dates = f.listAvailableDates(ctx.now, ctx.settings, []);

  assert.strictEqual(dates[0], '2026-12-21');
});

test('1枠の予約が上限ちょうどの3組のとき、その時間は出さない', () => {
  const ctx = makeCtx();

  const times = f.listAvailableTimes(
    '2026-12-21',
    ctx.now,
    ctx.settings,
    booked('2026-12-21', '12:00', 3),
  );

  assert.strictEqual(times.indexOf('12:00'), -1);
});

test('1枠の予約が上限より1組少ない2組のとき、その時間は出す', () => {
  const ctx = makeCtx();

  const times = f.listAvailableTimes(
    '2026-12-21',
    ctx.now,
    ctx.settings,
    booked('2026-12-21', '12:00', 2),
  );

  assert.ok(times.indexOf('12:00') >= 0);
});

test('キャンセルになった予約は、枠の数に入れない', () => {
  const ctx = makeCtx();
  const reservations = booked('2026-12-21', '12:00', 3);
  reservations[0].status = 'キャンセル';

  const times = f.listAvailableTimes('2026-12-21', ctx.now, ctx.settings, reservations);

  assert.ok(times.indexOf('12:00') >= 0);
});

test('その日の予約が2件あるとき、予約番号は3件目の R-20261221-003 になる', () => {
  const reservations = booked('2026-12-21', '12:00', 2);

  assert.strictEqual(f.buildReservationNumber('2026-12-21', reservations), 'R-20261221-003');
});

// ---------- 予約の流れ ----------

test('「予約」と送られたとき、日付をボタンで出して、日付を待つ状態になる', () => {
  const reply = f.buildReply(textEvent('予約'), makeCtx());

  assert.deepStrictEqual(quickLabels(reply.messages[0]).slice(0, 3), [
    '12/20（日）',
    '12/21（月）',
    '12/23（水）',
  ]);
  assert.deepStrictEqual(plain(reply.state), { step: 'date' });
});

test('日付のボタンが押されたとき、その日の時間をボタンで出す', () => {
  const reply = f.buildReply(
    postbackEvent('a=date&v=2026-12-21'),
    makeCtx({ state: { step: 'date' } }),
  );

  assert.strictEqual(reply.messages[0].text, '12/21（月）ですね。時間を選んでください。');
  assert.deepStrictEqual(plain(reply.state), { step: 'time', date: '2026-12-21' });
});

test('時間のボタンが押されたとき、1〜4名のボタンを出す', () => {
  const reply = f.buildReply(
    postbackEvent('a=time&v=12:00'),
    makeCtx({ state: { step: 'time', date: '2026-12-21' } }),
  );

  assert.deepStrictEqual(quickLabels(reply.messages[0]), ['1名', '2名', '3名', '4名']);
});

test('人数のボタンが押されたとき、内容を見せて確認する', () => {
  const reply = f.buildReply(
    postbackEvent('a=people&v=2'),
    makeCtx({ state: { step: 'people', date: '2026-12-21', time: '12:00' } }),
  );

  assert.strictEqual(reply.messages[0].text, 'この内容で予約しますか？\n12/21（月） 12:00〜 2名');
});

test('確認で「予約する」が押されたとき、予約番号つきで受け付け、記録する予約を返す', () => {
  const state = { step: 'confirm', date: '2026-12-21', time: '12:00', people: 2 };

  const reply = f.buildReply(postbackEvent('a=confirm&v=yes'), makeCtx({ state }));

  assert.deepStrictEqual(plain(reply.reservation), {
    number: 'R-20261221-001',
    date: '2026-12-21',
    time: '12:00',
    people: 2,
    status: '受付',
  });
  assert.match(reply.messages[0].text, /予約番号：R-20261221-001\n12\/21（月） 12:00〜 2名/);
  assert.strictEqual(reply.state, null);
});

test('確認している間に枠が埋まったとき、予約せずに日付から選び直してもらう', () => {
  const state = { step: 'confirm', date: '2026-12-21', time: '12:00', people: 2 };
  const reservations = booked('2026-12-21', '12:00', 3);

  const reply = f.buildReply(postbackEvent('a=confirm&v=yes'), makeCtx({ state, reservations }));

  assert.strictEqual(reply.reservation, undefined);
  assert.match(reply.messages[0].text, /ちょうど埋まってしまいました/);
  assert.deepStrictEqual(plain(reply.state), { step: 'date' });
});

test('同じ「予約する」が2回押されたとき、2回目は予約を作らない', () => {
  const state = { step: 'confirm', date: '2026-12-21', time: '12:00', people: 2 };
  const first = f.buildReply(postbackEvent('a=confirm&v=yes'), makeCtx({ state }));

  const second = f.buildReply(
    postbackEvent('a=confirm&v=yes'),
    makeCtx({ state: first.state, reservations: [first.reservation] }),
  );

  assert.strictEqual(second.reservation, undefined);
});

test('定休日の日付が送られてきたとき（ボタンの改ざん）、選び直してもらう', () => {
  const reply = f.buildReply(
    postbackEvent('a=date&v=2026-12-22'),
    makeCtx({ state: { step: 'date' } }),
  );

  assert.strictEqual(reply.messages[0].text, 'その日は選べません。別の日を選んでください。');
});

test('上限を超える9名が送られてきたとき（ボタンの改ざん）、予約に進まない', () => {
  const reply = f.buildReply(
    postbackEvent('a=people&v=9'),
    makeCtx({ state: { step: 'people', date: '2026-12-21', time: '12:00' } }),
  );

  assert.strictEqual(reply.messages[0].text, 'その人数は選べません。');
  assert.deepStrictEqual(plain(reply.state), { step: 'date' });
});

test('予約の途中で「やめる」と送られたとき、状態を消す', () => {
  const reply = f.buildReply(
    textEvent('やめる'),
    makeCtx({ state: { step: 'time', date: '2026-12-21' } }),
  );

  assert.strictEqual(reply.messages[0].text, '予約をやめました。');
  assert.strictEqual(reply.state, null);
});

test('前の日の古いボタンが押されたとき（状態が無い）、最初からやり直す', () => {
  const reply = f.buildReply(postbackEvent('a=time&v=12:00'), makeCtx({ state: null }));

  assert.strictEqual(reply.messages[0].text, '予約を最初からやり直します。');
  assert.deepStrictEqual(plain(reply.state), { step: 'date' });
});

test('空きが1つも無いとき、電話での問い合わせを案内する', () => {
  const settings = f.parseSettings([
    ['予約の時間', '11:00'],
    ['1枠の上限（組）', 1],
  ]);
  const reservations = [];
  for (let i = 0; i <= 7; i++) {
    reservations.push(...booked(f.addDays('2026-12-20', i), '11:00', 1));
  }

  const reply = f.buildReply(textEvent('予約'), makeCtx({ settings, reservations }));

  assert.match(reply.messages[0].text, /お電話でお問い合わせください/);
});

// ---------- そのほかのイベント ----------

test('友だち追加のとき、あいさつとメニュー・予約・よくある質問のボタンを返す', () => {
  const reply = f.buildReply(events.follow, makeCtx());

  assert.match(reply.messages[0].text, /^カフェ〇〇（架空）です。友だち追加ありがとうございます。/);
  assert.deepStrictEqual(quickLabels(reply.messages[0]), ['メニュー', '予約する', 'よくある質問']);
});

test('スタンプが送られたとき、文字で送ってほしいと返す', () => {
  const reply = f.buildReply(events.sticker, makeCtx());

  assert.strictEqual(
    reply.messages[0].text,
    'ごめんなさい、文字のメッセージにだけお答えできます。',
  );
});

test('ブロックされたとき（返事のトークンが無い）、何も返さない', () => {
  const reply = f.buildReply(events.unfollow, makeCtx());

  assert.deepStrictEqual(plain(reply.messages), []);
});

test('同じ webhookEventId が2回届いたとき、2回目は重複と判定する', () => {
  assert.strictEqual(f.isDuplicateEvent(events.text, []), false);
  assert.strictEqual(f.isDuplicateEvent(events.text, ['01SAMPLETEXT00000000000000']), true);
});

// ---------- LINEのメッセージの形 ----------

test('ボタンの文字が21文字のとき、19文字＋「…」の20文字にする', () => {
  const faqs = f.parseFaq([['あいうえおかきくけこさしすせそたちつてと？', 'x', '答え']]);

  const reply = f.buildReply(textEvent('よくある質問'), makeCtx({ faqs }));

  assert.strictEqual(quickLabels(reply.messages[0])[0], 'あいうえおかきくけこさしすせそたちつて…');
});

test('FAQが14件あるとき、ボタンは上限の13個にする', () => {
  const faqs = f.parseFaq(Array.from({ length: 14 }, (_, i) => ['質問' + i, 'k' + i, '答え']));

  const reply = f.buildReply(textEvent('よくある質問'), makeCtx({ faqs }));

  assert.strictEqual(reply.messages[0].quickReply.items.length, 13);
});

test('予約シートの行を作るとき、名前やユーザーIDは入らない', () => {
  const reservation = {
    number: 'R-20261221-001',
    date: '2026-12-21',
    time: '12:00',
    people: 2,
    status: '受付',
  };

  const row = f.buildReservationRow('now', reservation);

  assert.deepStrictEqual(plain(row), ['now', 'R-20261221-001', '2026-12-21', '12:00', 2, '受付']);
});

test('予約シートの日付と時刻が Date で入っているとき、文字の日付と時刻として読む', () => {
  const rows = [['t', 'R-1', new Date(2026, 11, 21), new Date(1899, 11, 30, 12, 0), 2, '受付']];

  const reservations = f.parseReservations(rows);

  assert.strictEqual(reservations[0].date, '2026-12-21');
  assert.strictEqual(reservations[0].time, '12:00');
});

// ---------- 秘密の値・送り方 ----------

test('src のコードに、プッシュ送信（通数に数えられる送り方）が無い', () => {
  const code = fs.readFileSync(path.join(ROOT, 'src', 'Main.gs'), 'utf8');

  assert.doesNotMatch(code, /message\/(push|multicast|broadcast|narrowcast)/);
  assert.match(code, /message\/reply/);
});

console.log('\n' + passed + ' 件 ok');
