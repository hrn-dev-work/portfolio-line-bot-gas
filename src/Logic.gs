/**
 * LINEの受信イベントから返事を組み立てる部分（シート・HTTP・キャッシュに触らない）。
 * Node.js でテストする（test/run.js）。データはすべて架空。
 *
 * 予約で受け取るのは「日付・時間・人数」だけ。名前・電話番号・LINEのユーザーIDはシートに残さない。
 */

var MASK = '***';
var MAX_QUICK_REPLY_ITEMS = 13; // LINEのクイックリプライは13個まで
var MAX_LABEL_LENGTH = 20; // ボタンの文字は20文字まで
var MAX_MESSAGES_PER_REPLY = 5; // 1回の返事で送れる吹き出しは5つまで
var LEAD_TIME_MINUTES = 30; // 当日の予約は、30分後より先の枠だけ受ける
var WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
// ボタン（リッチメニュー・クイックリプライ）から送られる言葉。文の一部ではなく、ぴったり同じときだけ反応する
var KEYWORDS = {
  menu: ['メニュー', 'めにゅー', 'menu', 'メニューを見る'],
  reserve: ['予約', 'よやく', '予約する', '予約したい'],
  faq: ['よくある質問', '質問', 'faq'],
  cancel: ['やめる', 'キャンセル', '中止'],
};

var DEFAULT_SETTINGS = {
  shopName: 'カフェ〇〇（架空）',
  closedWeekdays: [2], // 火曜定休
  timeSlots: ['11:00', '12:00', '13:00', '14:00', '15:00', '17:00', '18:00'],
  daysAhead: 7,
  capacityPerSlot: 3,
  maxPeople: 4,
  handoffMessage:
    'ありがとうございます。この内容は自動ではお答えできないため、スタッフから折り返しご連絡します（営業時間内に順番にお返事します）。',
};

var SETTING_KEYS = {
  店名: 'shopName',
  定休日: 'closedWeekdays',
  予約の時間: 'timeSlots',
  何日先まで予約を受けるか: 'daysAhead',
  '1枠の上限（組）': 'capacityPerSlot',
  LINEで受ける人数の上限: 'maxPeople',
  答えられないときの返事: 'handoffMessage',
};

// ---------- 小さな部品 ----------

/** 全角・半角、大文字・小文字、空白の違いをならす */
function normalizeText(text) {
  return String(text === null || text === undefined ? '' : text)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '');
}

function splitList_(value) {
  return String(value)
    .split(/[,、，\n]/)
    .map(function (s) {
      return s.trim();
    })
    .filter(function (s) {
      return s !== '';
    });
}

function pad2_(n) {
  return ('0' + n).slice(-2);
}

/** Date を日本時間の年月日・時刻にする（サーバーのタイムゾーンに左右されないように） */
function toJst(date) {
  var t = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  return {
    date: t.getUTCFullYear() + '-' + pad2_(t.getUTCMonth() + 1) + '-' + pad2_(t.getUTCDate()),
    minutes: t.getUTCHours() * 60 + t.getUTCMinutes(),
    weekday: t.getUTCDay(),
  };
}

/** 'yyyy-mm-dd' に日数を足す */
function addDays(dateText, days) {
  var p = dateText.split('-').map(Number);
  var t = new Date(Date.UTC(p[0], p[1] - 1, p[2] + days));
  return t.getUTCFullYear() + '-' + pad2_(t.getUTCMonth() + 1) + '-' + pad2_(t.getUTCDate());
}

function weekdayOf_(dateText) {
  var p = dateText.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
}

/** '2026-12-21' → '12/21（月）' */
function formatDateLabel(dateText) {
  var p = dateText.split('-').map(Number);
  return p[1] + '/' + p[2] + '（' + WEEKDAYS[weekdayOf_(dateText)] + '）';
}

function toMinutes_(timeText) {
  var m = String(timeText).match(/^(\d{1,2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
}

/** シートの時刻セル（Date か '11:00'）を 'hh:mm' にそろえる */
function toTimeText_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return pad2_(value.getHours()) + ':' + pad2_(value.getMinutes());
  }
  var minutes = toMinutes_(String(value).trim());
  return isNaN(minutes) ? '' : pad2_(Math.floor(minutes / 60)) + ':' + pad2_(minutes % 60);
}

function toDateText_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return value.getFullYear() + '-' + pad2_(value.getMonth() + 1) + '-' + pad2_(value.getDate());
  }
  var m = String(value).match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  return m ? m[1] + '-' + pad2_(Number(m[2])) + '-' + pad2_(Number(m[3])) : '';
}

// メールアドレスと日本の電話番号（01の作品と同じ考え方）
var EMAIL_PATTERN = /[A-Za-z0-9._%+-]+\s*[@＠]\s*[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
var PHONE_PATTERN =
  /(?<![0-9０-９])(?:\+81[\s\-‐－ー]?|[0０])[0-9０-９]{1,4}[\s\-‐－ー()（）]{0,2}[0-9０-９]{1,4}[\s\-‐－ー()（）]{0,2}[0-9０-９]{3,4}(?![0-9０-９])/g;

/** メールアドレスと電話番号を *** にする。「要対応」シートに書く前に使う */
function maskPersonalInfo(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(EMAIL_PATTERN, MASK)
    .replace(PHONE_PATTERN, function (match) {
      var digits = match.replace(/[^0-9０-９]/g, '');
      if (match.charAt(0) !== '+' && digits.length < 10) return match;
      return MASK;
    });
}

// ---------- シートを読む ----------

/** 「設定」シート（A列：項目、B列：値）。空欄や読めない値は既定値にする */
function parseSettings(rows) {
  var settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  (rows || []).forEach(function (row) {
    var key = SETTING_KEYS[String(row[0]).trim()];
    var value = row[1];
    if (!key || value === '' || value === null || value === undefined) return;

    if (key === 'closedWeekdays') {
      settings.closedWeekdays = splitList_(value)
        .map(function (s) {
          return WEEKDAYS.indexOf(s.replace(/曜日?$/, ''));
        })
        .filter(function (n) {
          return n >= 0;
        });
    } else if (key === 'timeSlots') {
      var slots = splitList_(value).map(toTimeText_).filter(Boolean);
      if (slots.length) settings.timeSlots = slots;
    } else if (key === 'daysAhead' || key === 'capacityPerSlot' || key === 'maxPeople') {
      var n = Number(value);
      if (Number.isInteger(n) && n >= 1) settings[key] = n;
    } else {
      settings[key] = String(value).trim();
    }
  });
  // クイックリプライに収まるよう、人数は最大10名まで
  settings.maxPeople = Math.min(settings.maxPeople, 10);
  return settings;
}

/** 「メニュー」シート：カテゴリ, 品名, 価格（円）, ひとこと */
function parseMenu(rows) {
  return (rows || [])
    .filter(function (row) {
      return String(row[1]).trim() !== '';
    })
    .map(function (row) {
      return {
        category: String(row[0]).trim() || 'その他',
        name: String(row[1]).trim(),
        priceYen: Number(row[2]),
        note: String(row[3] || '').trim(),
      };
    });
}

/** 「FAQ」シート：質問, キーワード（、区切り）, 答え */
function parseFaq(rows) {
  return (rows || [])
    .filter(function (row) {
      return String(row[0]).trim() !== '' && String(row[2]).trim() !== '';
    })
    .map(function (row) {
      return {
        question: String(row[0]).trim(),
        keywords: splitList_(row[1] || '').map(normalizeText),
        answer: String(row[2]).trim(),
      };
    });
}

/** 「予約」シート：受付日時, 予約番号, 予約日, 時間, 人数, 状態 */
function parseReservations(rows) {
  return (rows || [])
    .filter(function (row) {
      return String(row[1]).trim() !== '';
    })
    .map(function (row) {
      return {
        number: String(row[1]).trim(),
        date: toDateText_(row[2]),
        time: toTimeText_(row[3]),
        people: Number(row[4]),
        status: String(row[5] || '').trim(),
      };
    });
}

// ---------- メニュー・FAQ ----------

function formatYen_(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '円';
}

/** メニューをカテゴリごとの文章にする */
function buildMenuText(menu, shopName) {
  if (!menu.length) return 'ただいまメニューを準備中です。';
  var lines = ['【' + shopName + ' メニュー】'];
  var current = null;
  menu.forEach(function (item) {
    if (item.category !== current) {
      current = item.category;
      lines.push('', '■ ' + current);
    }
    var price = isFinite(item.priceYen) ? ' … ' + formatYen_(item.priceYen) : '';
    lines.push('・' + item.name + price + (item.note ? '（' + item.note + '）' : ''));
  });
  lines.push('', '※価格は税込みです。');
  return lines.join('\n');
}

/**
 * FAQを探す。質問文そのものか、キーワードがメッセージに含まれているものを選ぶ。
 * 複数当たったときは、当たったキーワードの文字数の合計が一番多いものにする。
 */
function findFaq(text, faqs) {
  var key = normalizeText(text);
  if (!key) return null;
  var best = null;
  var bestScore = 0;
  faqs.forEach(function (faq) {
    var score = normalizeText(faq.question) === key ? 1000 : 0;
    faq.keywords.forEach(function (word) {
      if (word && key.indexOf(word) >= 0) score += word.length;
    });
    if (score > bestScore) {
      best = faq;
      bestScore = score;
    }
  });
  return best;
}

// ---------- 予約の枠 ----------

/** 受付できる日付（今日から daysAhead 日先まで。定休日と、今日の受付が終わった日は除く） */
function listAvailableDates(now, settings, reservations) {
  var today = toJst(now).date;
  var dates = [];
  for (var i = 0; i <= settings.daysAhead; i++) {
    var date = addDays(today, i);
    if (settings.closedWeekdays.indexOf(weekdayOf_(date)) >= 0) continue;
    if (!listAvailableTimes(date, now, settings, reservations).length) continue;
    dates.push(date);
  }
  return dates.slice(0, MAX_QUICK_REPLY_ITEMS);
}

/** その日の空いている時間（当日は30分後より先だけ。上限の組数に達した枠は除く） */
function listAvailableTimes(date, now, settings, reservations) {
  var jst = toJst(now);
  if (date < jst.date) return [];
  return settings.timeSlots
    .filter(function (time) {
      return date !== jst.date || toMinutes_(time) >= jst.minutes + LEAD_TIME_MINUTES;
    })
    .filter(function (time) {
      return countBookings_(reservations, date, time) < settings.capacityPerSlot;
    })
    .slice(0, MAX_QUICK_REPLY_ITEMS);
}

function countBookings_(reservations, date, time) {
  return reservations.filter(function (r) {
    return r.date === date && r.time === time && r.status !== 'キャンセル';
  }).length;
}

/** 予約番号：R-予約日-その日の何件目か（3桁） */
function buildReservationNumber(date, reservations) {
  var sameDay = reservations.filter(function (r) {
    return r.date === date;
  }).length;
  return 'R-' + date.replace(/-/g, '') + '-' + ('00' + (sameDay + 1)).slice(-3);
}

// ---------- LINEのメッセージの形 ----------

function truncateLabel_(label) {
  var chars = Array.from(String(label));
  return chars.length <= MAX_LABEL_LENGTH ? chars.join('') : chars.slice(0, 19).join('') + '…';
}

function textMessage(text, quickItems) {
  var message = { type: 'text', text: String(text).slice(0, 5000) };
  if (quickItems && quickItems.length) {
    message.quickReply = { items: quickItems.slice(0, MAX_QUICK_REPLY_ITEMS) };
  }
  return message;
}

/** 押すと、その文字を送るボタン */
function messageItem(label, text) {
  return {
    type: 'action',
    action: { type: 'message', label: truncateLabel_(label), text: text || label },
  };
}

/** 押すと、画面には displayText を出し、ボットには data を送るボタン */
function postbackItem(label, data, displayText) {
  return {
    type: 'action',
    action: {
      type: 'postback',
      label: truncateLabel_(label),
      data: data,
      displayText: displayText || label,
    },
  };
}

function mainMenuItems_() {
  return [messageItem('メニュー'), messageItem('予約する', '予約'), messageItem('よくある質問')];
}

/** postback の data（'a=date&v=2026-12-21'）を読む */
function parsePostbackData(data) {
  var result = {};
  String(data || '')
    .split('&')
    .forEach(function (pair) {
      var i = pair.indexOf('=');
      if (i > 0) result[pair.slice(0, i)] = decodeURIComponent(pair.slice(i + 1));
    });
  return result;
}

// ---------- 返事を組み立てる ----------

function isCommand_(key, words) {
  return words.some(function (w) {
    return key === normalizeText(w);
  });
}

function startReservation_(ctx) {
  var dates = listAvailableDates(ctx.now, ctx.settings, ctx.reservations);
  if (!dates.length) {
    return {
      messages: [
        textMessage(
          '申し訳ありません。いまLINEで受けられる空きがありません。お電話でお問い合わせください。',
          mainMenuItems_(),
        ),
      ],
      state: null,
    };
  }
  var items = dates.map(function (date) {
    return postbackItem(formatDateLabel(date), 'a=date&v=' + date);
  });
  return {
    messages: [textMessage('ご予約の日にちを選んでください。', items)],
    state: { step: 'date' },
  };
}

function restart_(ctx, note) {
  var started = startReservation_(ctx);
  started.messages.unshift(textMessage(note));
  return started;
}

/** 予約の途中（ボタンが押されたとき） */
function handlePostback_(data, ctx) {
  var p = parsePostbackData(data);
  var state = ctx.state || {};
  var s = ctx.settings;

  if (p.a === 'date') {
    if (state.step !== 'date') return restart_(ctx, '予約を最初からやり直します。');
    if (listAvailableDates(ctx.now, s, ctx.reservations).indexOf(p.v) < 0) {
      return restart_(ctx, 'その日は選べません。別の日を選んでください。');
    }
    var times = listAvailableTimes(p.v, ctx.now, s, ctx.reservations);
    return {
      messages: [
        textMessage(
          formatDateLabel(p.v) + 'ですね。時間を選んでください。',
          times.map(function (time) {
            return postbackItem(time, 'a=time&v=' + time);
          }),
        ),
      ],
      state: { step: 'time', date: p.v },
    };
  }

  if (p.a === 'time') {
    if (state.step !== 'time') return restart_(ctx, '予約を最初からやり直します。');
    if (listAvailableTimes(state.date, ctx.now, s, ctx.reservations).indexOf(p.v) < 0) {
      return restart_(ctx, 'その時間は埋まってしまいました。別の日時を選んでください。');
    }
    var people = [];
    for (var n = 1; n <= s.maxPeople; n++) people.push(postbackItem(n + '名', 'a=people&v=' + n));
    return {
      messages: [
        textMessage(
          '人数を選んでください（' + (s.maxPeople + 1) + '名以上はお電話でお願いします）。',
          people,
        ),
      ],
      state: { step: 'people', date: state.date, time: p.v },
    };
  }

  if (p.a === 'people') {
    var count = Number(p.v);
    if (state.step !== 'people') return restart_(ctx, '予約を最初からやり直します。');
    if (!Number.isInteger(count) || count < 1 || count > s.maxPeople) {
      return restart_(ctx, 'その人数は選べません。');
    }
    return {
      messages: [
        textMessage(
          'この内容で予約しますか？\n' +
            formatDateLabel(state.date) +
            ' ' +
            state.time +
            '〜 ' +
            count +
            '名',
          [postbackItem('予約する', 'a=confirm&v=yes'), postbackItem('やめる', 'a=confirm&v=no')],
        ),
      ],
      state: { step: 'confirm', date: state.date, time: state.time, people: count },
    };
  }

  if (p.a === 'confirm') {
    if (p.v === 'no') {
      return {
        messages: [textMessage('予約をやめました。', mainMenuItems_())],
        state: null,
      };
    }
    if (state.step !== 'confirm') return restart_(ctx, '予約を最初からやり直します。');
    // 確認している間に埋まっていないか、もう一度確かめる
    if (listAvailableTimes(state.date, ctx.now, s, ctx.reservations).indexOf(state.time) < 0) {
      return restart_(ctx, '申し訳ありません。その時間はちょうど埋まってしまいました。');
    }
    var reservation = {
      number: buildReservationNumber(state.date, ctx.reservations),
      date: state.date,
      time: state.time,
      people: state.people,
      status: '受付',
    };
    return {
      messages: [
        textMessage(
          'ご予約を受け付けました。\n予約番号：' +
            reservation.number +
            '\n' +
            formatDateLabel(reservation.date) +
            ' ' +
            reservation.time +
            '〜 ' +
            reservation.people +
            '名\n\n変更・キャンセルは、予約番号を添えてこのトークでお知らせください。',
          mainMenuItems_(),
        ),
      ],
      state: null,
      reservation: reservation,
    };
  }

  return restart_(ctx, '予約を最初からやり直します。');
}

function handleText_(text, ctx) {
  var key = normalizeText(text);

  if (ctx.state && isCommand_(key, KEYWORDS.cancel)) {
    return { messages: [textMessage('予約をやめました。', mainMenuItems_())], state: null };
  }
  if (isCommand_(key, KEYWORDS.reserve)) {
    return startReservation_(ctx);
  }
  if (isCommand_(key, KEYWORDS.menu)) {
    return {
      messages: [textMessage(buildMenuText(ctx.menu, ctx.settings.shopName), mainMenuItems_())],
      state: null,
    };
  }
  if (isCommand_(key, KEYWORDS.faq)) {
    return {
      messages: [
        textMessage(
          'よくある質問です。知りたいものを押してください。',
          ctx.faqs.map(function (faq) {
            return messageItem(faq.question);
          }),
        ),
      ],
      state: null,
    };
  }

  var faq = findFaq(text, ctx.faqs);
  if (faq) return { messages: [textMessage(faq.answer, mainMenuItems_())], state: null };

  // 答えられないものは人に引き継ぐ。電話番号やメールアドレスは伏せてから記録する
  return {
    messages: [textMessage(ctx.settings.handoffMessage, mainMenuItems_())],
    state: null,
    inquiry: { text: maskPersonalInfo(text) },
  };
}

/**
 * LINEのイベント1つから、返事を組み立てる。
 * ctx：{ settings, menu, faqs, reservations, state（予約の途中の状態。なければ null）, now }
 * 戻り値：{ messages（返事。なければ空）, state（次の状態）, reservation?（記録する予約）, inquiry?（人が見るべき問い合わせ） }
 */
function buildReply(event, ctx) {
  var result;
  if (!event || !event.replyToken) {
    result = { messages: [], state: ctx.state || null };
  } else if (event.type === 'follow') {
    result = {
      messages: [
        textMessage(
          ctx.settings.shopName +
            'です。友だち追加ありがとうございます。\nメニュー・ご予約・よくある質問に、このトークでお答えします。',
          mainMenuItems_(),
        ),
      ],
      state: null,
    };
  } else if (event.type === 'postback') {
    result = handlePostback_(event.postback && event.postback.data, ctx);
  } else if (event.type === 'message' && event.message && event.message.type === 'text') {
    result = handleText_(event.message.text, ctx);
  } else if (event.type === 'message') {
    result = {
      messages: [
        textMessage('ごめんなさい、文字のメッセージにだけお答えできます。', mainMenuItems_()),
      ],
      state: ctx.state || null,
    };
  } else {
    result = { messages: [], state: ctx.state || null };
  }
  result.messages = result.messages.slice(0, MAX_MESSAGES_PER_REPLY);
  return result;
}

/** 同じイベントが2回届いたか（LINEは失敗したと思うと送り直すことがある） */
function isDuplicateEvent(event, seenIds) {
  var id = event && event.webhookEventId;
  if (!id) return false;
  return (seenIds || []).indexOf(id) >= 0;
}

/** 「予約」シートの1行 */
function buildReservationRow(now, reservation) {
  return [
    now,
    reservation.number,
    reservation.date,
    reservation.time,
    reservation.people,
    reservation.status,
  ];
}

if (typeof module !== 'undefined') {
  module.exports = {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    normalizeText: normalizeText,
    toJst: toJst,
    addDays: addDays,
    formatDateLabel: formatDateLabel,
    maskPersonalInfo: maskPersonalInfo,
    parseSettings: parseSettings,
    parseMenu: parseMenu,
    parseFaq: parseFaq,
    parseReservations: parseReservations,
    buildMenuText: buildMenuText,
    findFaq: findFaq,
    listAvailableDates: listAvailableDates,
    listAvailableTimes: listAvailableTimes,
    buildReservationNumber: buildReservationNumber,
    parsePostbackData: parsePostbackData,
    textMessage: textMessage,
    buildReply: buildReply,
    isDuplicateEvent: isDuplicateEvent,
    buildReservationRow: buildReservationRow,
  };
}
