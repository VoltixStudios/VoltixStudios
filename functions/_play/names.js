// A name the player types (ML-068): what is allowed, and what is not. The server alone decides; the page only shows the answer.
// Letters of any alphabet, digits, spaces and - ' _ ; 2 to 12 letters; no more than four digits, so that no telephone number fits; no dot,
// slash or @, so that no address or link does. Then a list of words, read through the usual disguises. It is not a complete list and cannot
// be: three players who report a name take it away (REPORTS_MAX in play.js).
export const NAME_MAX = 12;
// Found anywhere inside the name, once it is made plain: long enough, or strange enough, not to sit inside an innocent word.
const INSIDE = ('fuck motherf bitch nigger nigga faggot cunt whore slut pussy blowjob handjob dildo porn hentai rapist pedoph paedoph pedofil pederast jizz wanker asshole bastard ' +
  'hitler kkk heilh jihad terrorist holocaust gaschamber killyourself suicid childporn ' +
  'putamadr hijadep mierda cabron gilipoll maricon mamada pendej chinga culero zorra follar hijodep coño cojon pajero ' +
  'filldep capullo malparit ' +
  'putain salope connard connasse encule enculer batard niquer niquet tagueule pouffiasse branleur ' +
  'scheiss arschl fotze hurens wichser schlampe missgeburt schwuchtel neger ' +
  'cazzo stronz vaffanc puttana coglion minchia frocio bocchin ' +
  'caralho buceta viado foder fodase arrombad piranha punheta ' +
  'сука бляд блят хуй хуе хуё пизд ебат ебан ебал ёбан мудак мудил гандон пидор пидар шлюх залуп ' +
  'orospu siktir sikim sikey amcik amına götveren yarrak yarak pezevenk kahpe ' +
  'kontol memek ngentot bangsat jancok pepek bajingan pelacur ' +
  'شرموط قحب كسمك كسام نيك زبي خول عرص منيوك طيز ' +
  '操你 肏 傻逼 傻屄 煞笔 鸡巴 雞巴 婊子 妈的 媽的 你妈 你媽 强奸 強姦 法轮 習近平 习近平 屄 幹你 ' +
  'चूत चुत लंड लौड़ा मादरचोद बहनचोद भोसड रंडी गांड हरामी chutiya madarchod bhenchod bhosdi gaand ' +
  'চোদ মাগি খানকি গুদ ধোন ' +
  'まんこ マンコ ちんこ チンコ ちんぽ チンポ くたばれ 死ね しね レイプ ' +
  '씨발 시발 씨빨 병신 개새끼 지랄 보지 자지 섹스 좆 니애미 창녀').split(' ');
// Only as a word of its own: short, or part of ordinary words and names (Dickens, Sussex, Cassandra).
const WORD = new Set(('ass arse dick cock tit tits sex sexy rape kill die fag homo anus penis vagina cum coon spic chink kike gook paki retard twat crap shit piss hell ' +
  'puta putas puto putos merda merdas cony collo collons troia nazi nazis isis culo teta tetas pene pito paja caca negro puton sudaca nègre pd con bite cul chatte nique sau arsch sack hure figa culo tette negro cu bicha ' +
  'pic sik asu ibne anjing polla pollas verga porra fuk fuks wank gay lesbo hs ss 88 1488 666 ' +
  // nobody may look like the studio or the game
  'admin administrator moderator mod official oficial officiel offiziell support soporte staff system google android voltix voltixstudios matsuri matsurilights').split(' '));
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g' };
const plain = s => s.normalize('NFKD').replace(/\p{M}/gu, '').normalize('NFC').toLowerCase();
const squeeze = s => s.replace(/(.)\1+/gu, '$1');
const P = INSIDE.map(w => [plain(w).replace(/[^\p{L}\p{N}]/gu, ''), squeeze(plain(w).replace(/[^\p{L}\p{N}]/gu, ''))]).filter(w => w[0]);
// Marks are letters in the Indic scripts and in Arabic: there the word is looked for as it is written too.
const RAW = INSIDE.filter(w => /\p{M}/u.test(w) || /[^\u0000-\u024f]/u.test(w));
export function cleanName(s) {
  if (typeof s !== 'string' || s.length > 60) return null;
  const n = s.normalize('NFKC').replace(/\s+/gu, ' ').trim(), letters = [...n.replace(/\p{M}/gu, '')].length;
  if (letters < 2 || letters > NAME_MAX || [...n].length > 2 * NAME_MAX || !/^[\p{L}\p{M}\p{N} '_-]+$/u.test(n) || !/\p{L}/u.test(n)) return null;
  if ((n.match(/\p{N}/gu) || []).length > 4 || /\p{M}{4}/u.test(n)) return null;
  const words = plain(n).split(/[^\p{L}\p{N}]+/u).filter(Boolean), leet = w => [...w].map(c => LEET[c] || c).join('');
  if (words.some(w => WORD.has(w) || WORD.has(leet(w)) || WORD.has(leet(w).replace(/(.)\1\1+/gu, '$1'))) || WORD.has(words.join('')) || WORD.has(leet(words.join('')))) return null;
  for (const j of [words.join(''), leet(words.join(''))]) if (P.some(([w, q]) => j.includes(w) || (q.length > 3 && squeeze(j).includes(q)))) return null;
  const low = n.toLowerCase().replace(/[\s'_-]/gu, ''); if (RAW.some(w => low.includes(w.normalize('NFKC').toLowerCase()))) return null;
  return n;
}
