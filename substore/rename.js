/**
 * Sub-Store 整合订阅统一重命名脚本
 * - 输出：国旗 国家/地区缩写 序号 [DIP] 🏠 [倍率] [线路] - 机场名
 * - 先按机场分组，再在机场内按国家/地区连续编号和集中排序
 * - 实验性节点固定为 0.2x
 * @author Orion
 */
// noinspection JSUnusedGlobalSymbols

// 台湾节点仍用 TW 识别和编号，仅显示层沿用中国国旗，兼容不支持台湾旗帜的客户端。
const REGION_FLAG_DISPLAY_OVERRIDES = {
    TW: 'CN'
};

const ISO_REGION_CODES = `
    AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
    CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO
    FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE
    JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO
    MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW
    PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM
    TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW
`.trim().split(/\s+/);

// ISO 地区名随脚本提供，兼容没有 Intl.DisplayNames 的运行环境。
const REGION_NAMES = `
AD|Andorra|安道尔|安道爾
AE|United Arab Emirates|阿拉伯联合酋长国|阿拉伯聯合大公國
AF|Afghanistan|阿富汗
AG|Antigua & Barbuda|安提瓜和巴布达|安地卡及巴布達
AI|Anguilla|安圭拉|安奎拉
AL|Albania|阿尔巴尼亚|阿爾巴尼亞
AM|Armenia|亚美尼亚|亞美尼亞
AO|Angola|安哥拉
AQ|Antarctica|南极洲|南極洲
AR|Argentina|阿根廷
AS|American Samoa|美属萨摩亚|美屬薩摩亞
AT|Austria|奥地利|奧地利
AU|Australia|澳大利亚|澳洲
AW|Aruba|阿鲁巴|荷屬阿魯巴
AX|Åland Islands|奥兰群岛|奧蘭群島
AZ|Azerbaijan|阿塞拜疆|亞塞拜然
BA|Bosnia & Herzegovina|波斯尼亚和黑塞哥维那|波士尼亞與赫塞哥維納
BB|Barbados|巴巴多斯|巴貝多
BD|Bangladesh|孟加拉国|孟加拉
BE|Belgium|比利时|比利時
BF|Burkina Faso|布基纳法索|布吉納法索
BG|Bulgaria|保加利亚|保加利亞
BH|Bahrain|巴林
BI|Burundi|布隆迪|蒲隆地
BJ|Benin|贝宁|貝南
BL|St. Barthélemy|圣巴泰勒米|聖巴瑟米
BM|Bermuda|百慕大|百慕達
BN|Brunei|文莱|汶萊
BO|Bolivia|玻利维亚|玻利維亞
BQ|Caribbean Netherlands|荷属加勒比区|荷蘭加勒比區
BR|Brazil|巴西
BS|Bahamas|巴哈马|巴哈馬
BT|Bhutan|不丹
BV|Bouvet Island|布韦岛|布威島
BW|Botswana|博茨瓦纳|波札那
BY|Belarus|白俄罗斯|白俄羅斯
BZ|Belize|伯利兹|貝里斯
CA|Canada|加拿大
CC|Cocos (Keeling) Islands|科科斯（基林）群岛|科克斯（基靈）群島
CD|Congo - Kinshasa|刚果（金）|剛果（金夏沙）
CF|Central African Republic|中非共和国|中非共和國
CG|Congo - Brazzaville|刚果（布）|剛果（布拉薩）
CH|Switzerland|瑞士
CI|Côte d’Ivoire|科特迪瓦|象牙海岸
CK|Cook Islands|库克群岛|庫克群島
CL|Chile|智利
CM|Cameroon|喀麦隆|喀麥隆
CN|China|中国|中國
CO|Colombia|哥伦比亚|哥倫比亞
CR|Costa Rica|哥斯达黎加|哥斯大黎加
CU|Cuba|古巴
CV|Cape Verde|佛得角|維德角
CW|Curaçao|库拉索|庫拉索
CX|Christmas Island|圣诞岛|聖誕島
CY|Cyprus|塞浦路斯|賽普勒斯
CZ|Czechia|捷克
DE|Germany|德国|德國
DJ|Djibouti|吉布提|吉布地
DK|Denmark|丹麦|丹麥
DM|Dominica|多米尼克
DO|Dominican Republic|多米尼加共和国|多明尼加共和國
DZ|Algeria|阿尔及利亚|阿爾及利亞
EC|Ecuador|厄瓜多尔|厄瓜多
EE|Estonia|爱沙尼亚|愛沙尼亞
EG|Egypt|埃及
EH|Western Sahara|西撒哈拉
ER|Eritrea|厄立特里亚|厄利垂亞
ES|Spain|西班牙
ET|Ethiopia|埃塞俄比亚|衣索比亞
FI|Finland|芬兰|芬蘭
FJ|Fiji|斐济|斐濟
FK|Falkland Islands|福克兰群岛|福克蘭群島
FM|Micronesia|密克罗尼西亚|密克羅尼西亞
FO|Faroe Islands|法罗群岛|法羅群島
FR|France|法国|法國
GA|Gabon|加蓬|加彭
GB|United Kingdom|英国|英國
GD|Grenada|格林纳达|格瑞那達
GE|Georgia|格鲁吉亚|喬治亞
GF|French Guiana|法属圭亚那|法屬圭亞那
GG|Guernsey|根西岛|根息
GH|Ghana|加纳|迦納
GI|Gibraltar|直布罗陀|直布羅陀
GL|Greenland|格陵兰|格陵蘭
GM|Gambia|冈比亚|甘比亞
GN|Guinea|几内亚|幾內亞
GP|Guadeloupe|瓜德罗普|瓜地洛普
GQ|Equatorial Guinea|赤道几内亚|赤道幾內亞
GR|Greece|希腊|希臘
GS|South Georgia & South Sandwich Islands|南乔治亚和南桑威奇群岛|南喬治亞與南三明治群島
GT|Guatemala|危地马拉|瓜地馬拉
GU|Guam|关岛|關島
GW|Guinea-Bissau|几内亚比绍|幾內亞比索
GY|Guyana|圭亚那|蓋亞那
HK|Hong Kong SAR China|中国香港特别行政区|中國香港特別行政區
HM|Heard Island & McDonald Islands|赫德岛和麦克唐纳群岛|赫德島及麥唐納群島
HN|Honduras|洪都拉斯|宏都拉斯
HR|Croatia|克罗地亚|克羅埃西亞
HT|Haiti|海地
HU|Hungary|匈牙利
ID|Indonesia|印度尼西亚|印尼
IE|Ireland|爱尔兰|愛爾蘭
IL|Israel|以色列
IM|Isle of Man|马恩岛|曼島
IN|India|印度
IO|British Indian Ocean Territory|英属印度洋领地|英屬印度洋領地
IQ|Iraq|伊拉克
IR|Iran|伊朗
IS|Iceland|冰岛|冰島
IT|Italy|意大利|義大利
JE|Jersey|泽西岛|澤西島
JM|Jamaica|牙买加|牙買加
JO|Jordan|约旦|約旦
JP|Japan|日本
KE|Kenya|肯尼亚|肯亞
KG|Kyrgyzstan|吉尔吉斯斯坦|吉爾吉斯
KH|Cambodia|柬埔寨
KI|Kiribati|基里巴斯|吉里巴斯
KM|Comoros|科摩罗|葛摩
KN|St. Kitts & Nevis|圣基茨和尼维斯|聖克里斯多福及尼維斯
KP|North Korea|朝鲜|北韓
KR|South Korea|韩国|南韓
KW|Kuwait|科威特
KY|Cayman Islands|开曼群岛|開曼群島
KZ|Kazakhstan|哈萨克斯坦|哈薩克
LA|Laos|老挝|寮國
LB|Lebanon|黎巴嫩
LC|St. Lucia|圣卢西亚|聖露西亞
LI|Liechtenstein|列支敦士登|列支敦斯登
LK|Sri Lanka|斯里兰卡|斯里蘭卡
LR|Liberia|利比里亚|賴比瑞亞
LS|Lesotho|莱索托|賴索托
LT|Lithuania|立陶宛
LU|Luxembourg|卢森堡|盧森堡
LV|Latvia|拉脱维亚|拉脫維亞
LY|Libya|利比亚|利比亞
MA|Morocco|摩洛哥
MC|Monaco|摩纳哥|摩納哥
MD|Moldova|摩尔多瓦|摩爾多瓦
ME|Montenegro|黑山|蒙特內哥羅
MF|St. Martin|法属圣马丁|法屬聖馬丁
MG|Madagascar|马达加斯加|馬達加斯加
MH|Marshall Islands|马绍尔群岛|馬紹爾群島
MK|North Macedonia|北马其顿|北馬其頓
ML|Mali|马里|馬利
MM|Myanmar (Burma)|缅甸|緬甸
MN|Mongolia|蒙古
MO|Macao SAR China|中国澳门特别行政区|中國澳門特別行政區
MP|Northern Mariana Islands|北马里亚纳群岛|北馬利安納群島
MQ|Martinique|马提尼克|馬丁尼克
MR|Mauritania|毛里塔尼亚|茅利塔尼亞
MS|Montserrat|蒙特塞拉特|蒙哲臘
MT|Malta|马耳他|馬爾他
MU|Mauritius|毛里求斯|模里西斯
MV|Maldives|马尔代夫|馬爾地夫
MW|Malawi|马拉维|馬拉威
MX|Mexico|墨西哥
MY|Malaysia|马来西亚|馬來西亞
MZ|Mozambique|莫桑比克|莫三比克
NA|Namibia|纳米比亚|納米比亞
NC|New Caledonia|新喀里多尼亚|新喀里多尼亞
NE|Niger|尼日尔|尼日
NF|Norfolk Island|诺福克岛|諾福克島
NG|Nigeria|尼日利亚|奈及利亞
NI|Nicaragua|尼加拉瓜
NL|Netherlands|荷兰|荷蘭
NO|Norway|挪威
NP|Nepal|尼泊尔|尼泊爾
NR|Nauru|瑙鲁|諾魯
NU|Niue|纽埃|紐埃島
NZ|New Zealand|新西兰|紐西蘭
OM|Oman|阿曼
PA|Panama|巴拿马|巴拿馬
PE|Peru|秘鲁|秘魯
PF|French Polynesia|法属波利尼西亚|法屬玻里尼西亞
PG|Papua New Guinea|巴布亚新几内亚|巴布亞紐幾內亞
PH|Philippines|菲律宾|菲律賓
PK|Pakistan|巴基斯坦
PL|Poland|波兰|波蘭
PM|St. Pierre & Miquelon|圣皮埃尔和密克隆群岛|聖皮埃與密克隆群島
PN|Pitcairn Islands|皮特凯恩群岛|皮特肯群島
PR|Puerto Rico|波多黎各
PS|Palestinian Territories|巴勒斯坦领土|巴勒斯坦自治區
PT|Portugal|葡萄牙
PW|Palau|帕劳|帛琉
PY|Paraguay|巴拉圭
QA|Qatar|卡塔尔|卡達
RE|Réunion|留尼汪|留尼旺
RO|Romania|罗马尼亚|羅馬尼亞
RS|Serbia|塞尔维亚|塞爾維亞
RU|Russia|俄罗斯|俄羅斯
RW|Rwanda|卢旺达|盧安達
SA|Saudi Arabia|沙特阿拉伯|沙烏地阿拉伯
SB|Solomon Islands|所罗门群岛|索羅門群島
SC|Seychelles|塞舌尔|塞席爾
SD|Sudan|苏丹|蘇丹
SE|Sweden|瑞典
SG|Singapore|新加坡
SH|St. Helena, Ascension & Tristan da Cunha|圣赫勒拿|聖赫勒拿島
SI|Slovenia|斯洛文尼亚|斯洛維尼亞
SJ|Svalbard & Jan Mayen|斯瓦尔巴和扬马延|挪威屬斯瓦巴及尖棉
SK|Slovakia|斯洛伐克
SL|Sierra Leone|塞拉利昂|獅子山
SM|San Marino|圣马力诺|聖馬利諾
SN|Senegal|塞内加尔|塞內加爾
SO|Somalia|索马里|索馬利亞
SR|Suriname|苏里南|蘇利南
SS|South Sudan|南苏丹|南蘇丹
ST|São Tomé & Príncipe|圣多美和普林西比|聖多美普林西比
SV|El Salvador|萨尔瓦多|薩爾瓦多
SX|Sint Maarten|荷属圣马丁|荷屬聖馬丁
SY|Syria|叙利亚|敘利亞
SZ|Eswatini|斯威士兰|史瓦帝尼
TC|Turks & Caicos Islands|特克斯和凯科斯群岛|土克斯及開科斯群島
TD|Chad|乍得|查德
TF|French Southern and Antarctic Lands|法属南部领地|法屬南部屬地
TG|Togo|多哥
TH|Thailand|泰国|泰國
TJ|Tajikistan|塔吉克斯坦|塔吉克
TK|Tokelau|托克劳|托克勞群島
TL|Timor-Leste|东帝汶|東帝汶
TM|Turkmenistan|土库曼斯坦|土庫曼
TN|Tunisia|突尼斯|突尼西亞
TO|Tonga|汤加|東加
TR|Türkiye|土耳其
TT|Trinidad & Tobago|特立尼达和多巴哥|千里達及托巴哥
TV|Tuvalu|图瓦卢|吐瓦魯
TW|Taiwan|台湾|台灣
TZ|Tanzania|坦桑尼亚|坦尚尼亞
UA|Ukraine|乌克兰|烏克蘭
UG|Uganda|乌干达|烏干達
UM|U.S. Outlying Islands|美国本土外小岛屿|美國本土外小島嶼
US|United States|美国|美國
UY|Uruguay|乌拉圭|烏拉圭
UZ|Uzbekistan|乌兹别克斯坦|烏茲別克
VA|Vatican City|梵蒂冈|梵蒂岡
VC|St. Vincent & Grenadines|圣文森特和格林纳丁斯|聖文森及格瑞那丁
VE|Venezuela|委内瑞拉|委內瑞拉
VG|British Virgin Islands|英属维尔京群岛|英屬維京群島
VI|U.S. Virgin Islands|美属维尔京群岛|美屬維京群島
VN|Vietnam|越南
VU|Vanuatu|瓦努阿图|萬那杜
WF|Wallis & Futuna|瓦利斯和富图纳|瓦利斯群島和富圖那群島
WS|Samoa|萨摩亚|薩摩亞
YE|Yemen|也门|葉門
YT|Mayotte|马约特|馬約特島
ZA|South Africa|南非
ZM|Zambia|赞比亚|尚比亞
ZW|Zimbabwe|津巴布韦|辛巴威
`.trim();

const REGION_ALIASES = [
    ['AT&T', 'US'],
    ['LAX', 'US'],
    ['SJC', 'US'], ['SFO', 'US'], ['SEA', 'US'], ['NYC', 'US'], ['IAD', 'US'], ['DFW', 'US'],
    ['Los Angeles', 'US'], ['San Jose', 'US'], ['San Francisco', 'US'], ['Seattle', 'US'],
    ['New York', 'US'], ['Dallas', 'US'], ['Chicago', 'US'], ['Ashburn', 'US'],
    ['洛杉矶', 'US'], ['洛杉磯', 'US'], ['圣何塞', 'US'], ['聖何塞', 'US'],
    ['西雅图', 'US'], ['西雅圖', 'US'], ['纽约', 'US'], ['紐約', 'US'],
    ['HKG', 'HK'], ['MFM', 'MO'], ['SIN', 'SG'], ['SGP', 'SG'],
    ['TYO', 'JP'], ['NRT', 'JP'], ['HND', 'JP'], ['KIX', 'JP'], ['OSA', 'JP'], ['JPN', 'JP'],
    ['Tokyo', 'JP'], ['Osaka', 'JP'], ['东京', 'JP'], ['東京', 'JP'], ['大阪', 'JP'],
    ['ICN', 'KR'], ['SEL', 'KR'], ['Seoul', 'KR'], ['首尔', 'KR'], ['首爾', 'KR'],
    ['Taipei', 'TW'], ['台北', 'TW'], ['臺北', 'TW'], ['KHH', 'TW'], ['高雄', 'TW'],
    ['FRA', 'DE'], ['Frankfurt', 'DE'], ['法兰克福', 'DE'], ['法蘭克福', 'DE'],
    ['AMS', 'NL'], ['Amsterdam', 'NL'], ['阿姆斯特丹', 'NL'],
    ['LHR', 'UK'], ['LON', 'UK'], ['London', 'UK'], ['伦敦', 'UK'], ['倫敦', 'UK'],
    ['CDG', 'FR'], ['Paris', 'FR'], ['巴黎', 'FR'],
    ['YYZ', 'CA'], ['YVR', 'CA'], ['Toronto', 'CA'], ['Vancouver', 'CA'],
    ['多伦多', 'CA'], ['多倫多', 'CA'], ['温哥华', 'CA'], ['溫哥華', 'CA'],
    ['SYD', 'AU'], ['MEL', 'AU'], ['Sydney', 'AU'], ['Melbourne', 'AU'],
    ['悉尼', 'AU'], ['墨尔本', 'AU'], ['墨爾本', 'AU'],
    ['United States of America', 'US'], ['United States', 'US'], ['U.S.A.', 'US'], ['USA', 'US'],
    ['United Arab Emirates', 'AE'], ['UAE', 'AE'],
    ['United Kingdom', 'UK'], ['Great Britain', 'UK'], ['Britain', 'UK'], ['England', 'UK'], ['UK', 'UK'],
    ['Russian Federation', 'RU'], ['Russia', 'RU'],
    ['Republic of Korea', 'KR'], ['South Korea', 'KR'], ['Korea', 'KR'],
    ['North Korea', 'KP'], ['DPRK', 'KP'],
    ['Hong Kong', 'HK'], ['Hongkong', 'HK'], ['HK', 'HK'],
    ['Macau', 'MO'], ['Macao', 'MO'],
    ['Taiwan', 'TW'], ['TW', 'TW'], ['TPE', 'TW'],
    ['家宽HiNet', 'TW'], ['家寬HiNet', 'TW'], ['家宽Seednet', 'TW'], ['家寬Seednet', 'TW'],
    ['Singapore', 'SG'], ['SG', 'SG'],
    ['Japan', 'JP'], ['JP', 'JP'],
    ['Australia', 'AU'], ['AU', 'AU'],
    ['US', 'US'],
    ['香港', 'HK'], ['澳门', 'MO'], ['澳門', 'MO'],
    ['台湾', 'TW'], ['台灣', 'TW'], ['臺灣', 'TW'],
    ['新加坡', 'SG'], ['狮城', 'SG'], ['獅城', 'SG'],
    ['日本', 'JP'], ['美国', 'US'], ['美國', 'US'], ['美西', 'US'], ['美东', 'US'], ['美東', 'US'],
    ['英国', 'UK'], ['英國', 'UK'], ['阿联酋', 'AE'], ['阿聯酋', 'AE'],
    ['韩国', 'KR'], ['韓國', 'KR'], ['南韩', 'KR'], ['南韓', 'KR'],
    ['朝鲜', 'KP'], ['朝鮮', 'KP'], ['俄罗斯', 'RU'], ['俄羅斯', 'RU'],
    ['中国', 'CN'], ['中國', 'CN'], ['澳大利亚', 'AU'], ['澳大利亞', 'AU'], ['澳洲', 'AU'],
    ['Netherlands', 'NL'], ['Holland', 'NL'], ['荷兰', 'NL'], ['荷蘭', 'NL'],
    ['Switzerland', 'CH'], ['瑞士', 'CH'], ['France', 'FR'], ['法国', 'FR'], ['法國', 'FR'],
    ['Germany', 'DE'], ['德国', 'DE'], ['德國', 'DE'], ['Sweden', 'SE'], ['瑞典', 'SE'],
    ['Bulgaria', 'BG'], ['保加利亚', 'BG'], ['保加利亞', 'BG'],
    ['Austria', 'AT'], ['奥地利', 'AT'], ['奧地利', 'AT'],
    ['Ireland', 'IE'], ['爱尔兰', 'IE'], ['愛爾蘭', 'IE'],
    ['Turkey', 'TR'], ['Türkiye', 'TR'], ['土耳其', 'TR'],
    ['Hungary', 'HU'], ['匈牙利', 'HU'], ['Canada', 'CA'], ['加拿大', 'CA'],
    ['Italy', 'IT'], ['意大利', 'IT'], ['義大利', 'IT'], ['Spain', 'ES'], ['西班牙', 'ES'],
    ['New Zealand', 'NZ'], ['新西兰', 'NZ'], ['新西蘭', 'NZ'],
    ['Thailand', 'TH'], ['泰国', 'TH'], ['泰國', 'TH'], ['Vietnam', 'VN'], ['越南', 'VN'],
    ['Pakistan', 'PK'], ['巴基斯坦', 'PK'], ['Israel', 'IL'], ['以色列', 'IL'],
    ['Philippines', 'PH'], ['菲律宾', 'PH'], ['菲律賓', 'PH'],
    ['Malaysia', 'MY'], ['马来西亚', 'MY'], ['馬來西亞', 'MY'],
    ['Egypt', 'EG'], ['埃及', 'EG'], ['Nigeria', 'NG'], ['尼日利亚', 'NG'], ['尼日利亞', 'NG'],
    ['Moldova', 'MD'], ['摩尔多瓦', 'MD'], ['摩爾多瓦', 'MD'],
    ['Ukraine', 'UA'], ['乌克兰', 'UA'], ['烏克蘭', 'UA'],
    ['Brazil', 'BR'], ['巴西', 'BR'], ['Chile', 'CL'], ['智利', 'CL'],
    ['Argentina', 'AR'], ['阿根廷', 'AR'], ['India', 'IN'], ['印度', 'IN'],
    ['Indonesia', 'ID'], ['印度尼西亚', 'ID'], ['印度尼西亞', 'ID'], ['印尼', 'ID'],
    ['Mexico', 'MX'], ['墨西哥', 'MX'],
    ['North Macedonia', 'MK'], ['Macedonia', 'MK'], ['北马其顿', 'MK'], ['北馬其頓', 'MK'], ['马其顿', 'MK'], ['馬其頓', 'MK'],
    ['Lithuania', 'LT'], ['立陶宛', 'LT'], ['Saudi Arabia', 'SA'], ['沙特阿拉伯', 'SA'], ['沙特', 'SA'],
    ['Czechia', 'CZ'], ['Czech', 'CZ'], ['捷克', 'CZ'], ['South Africa', 'ZA'], ['南非', 'ZA'],
    ['Denmark', 'DK'], ['丹麦', 'DK'], ['丹麥', 'DK'], ['Togo', 'TG'], ['多哥', 'TG'],
    ['Norway', 'NO'], ['挪威', 'NO'], ['Morocco', 'MA'], ['摩洛哥', 'MA'], ['卡萨布兰卡', 'MA'], ['卡薩布蘭卡', 'MA'],
    ['Azerbaijan', 'AZ'], ['阿塞拜疆', 'AZ'], ['Romania', 'RO'], ['罗马尼亚', 'RO'], ['羅馬尼亞', 'RO'],
    ['Colombia', 'CO'], ['哥伦比亚', 'CO'], ['哥倫比亞', 'CO'],
    ['Kazakhstan', 'KZ'], ['哈萨克斯坦', 'KZ'], ['哈薩克斯坦', 'KZ'],
    ['Kyrgyzstan', 'KG'], ['吉尔吉斯斯坦', 'KG'], ['吉爾吉斯斯坦', 'KG'],
    ['Nepal', 'NP'], ['尼泊尔', 'NP'], ['尼泊爾', 'NP'],
    ['Bangladesh', 'BD'], ['孟加拉国', 'BD'], ['孟加拉國', 'BD'],
    ['Myanmar', 'MM'], ['Burma', 'MM'], ['缅甸', 'MM'], ['緬甸', 'MM'],
    ['Cambodia', 'KH'], ['柬埔寨', 'KH']
];

const REGEX_SPECIAL_CHARS = /[.*+?^${}()|[\]\\]/g;
const LEADING_FLAG_REGEX = /^([\u{1F1E6}-\u{1F1FF}]{2}|🏴‍☠️)\s*/u;
const INLINE_FLAG_REGEX = /^(.{1,24}?)([\u{1F1E6}-\u{1F1FF}]{2}|🏴‍☠️)\s*(.*)$/u;
const LEADING_MOJIBAKE_FLAG_REGEX = /^((?:ð[\u0080-\u00BF]{3}){2})\s*/;
const HAS_NON_BMP_FLAG_REGEX = /[\u{1F1E6}-\u{1F1FF}]|🏴‍☠️/u;
const regionCodeSet = new Set([...ISO_REGION_CODES, 'UK']);
const flagByRegionCode = new Map();

const decodeMojibakeUtf8 = value => {
    try {
        let encoded = '';
        for (let i = 0; i < value.length; i++) {
            encoded += `%${value.charCodeAt(i).toString(16).padStart(2, '0')}`;
        }
        return decodeURIComponent(encoded);
    } catch {
        return '';
    }
};

const BUILTIN_UTILS = {
    escapeRegex: value => String(value).replace(REGEX_SPECIAL_CHARS, '\\$&'),
    flagToRegionCode: flag => {
        if (!flag || flag.length !== 4) return '';
        const first = flag.codePointAt(0);
        const second = flag.codePointAt(2);
        if (first < 0x1F1E6 || first > 0x1F1FF || second < 0x1F1E6 || second > 0x1F1FF) return '';
        const code = String.fromCharCode(first - 0x1F1E6 + 65, second - 0x1F1E6 + 65);
        const mapped = code === 'GB' ? 'UK' : code;
        return regionCodeSet.has(mapped) ? mapped : '';
    },
    regionCodeToFlag: regionCode => {
        const cached = flagByRegionCode.get(regionCode);
        if (cached !== undefined) return cached;
        const flagCode = regionCode === 'UK' ? 'GB' : regionCode;
        const flag = /^[A-Z]{2}$/.test(flagCode)
            ? String.fromCodePoint(flagCode.charCodeAt(0) - 65 + 0x1F1E6, flagCode.charCodeAt(1) - 65 + 0x1F1E6)
            : '';
        flagByRegionCode.set(regionCode, flag);
        return flag;
    },
    splitLeadingOrInlineFlag: name => {
        let cleanName = String(name || '').trim();
        if (cleanName.startsWith('ð')) {
            cleanName = cleanName.replace(LEADING_MOJIBAKE_FLAG_REGEX, (_, mojibakeFlag) => {
                const decodedFlag = decodeMojibakeUtf8(mojibakeFlag);
                return LEADING_FLAG_REGEX.test(decodedFlag) ? `${decodedFlag} ` : '';
            }).trim();
        }
        if (!HAS_NON_BMP_FLAG_REGEX.test(cleanName)) {
            return { flag: '', text: cleanName };
        }
        const leadingFlagMatch = LEADING_FLAG_REGEX.exec(cleanName);
        if (leadingFlagMatch) {
            return {
                flag: leadingFlagMatch[1],
                text: cleanName.slice(leadingFlagMatch[0].length).trim()
            };
        }
        const inlineFlagMatch = INLINE_FLAG_REGEX.exec(cleanName);
        if (!inlineFlagMatch) return { flag: '', text: cleanName };
        const prefix = inlineFlagMatch[1].trim();
        const rest = inlineFlagMatch[3].trim();
        return {
            flag: inlineFlagMatch[2],
            text: rest ? `${prefix} ${rest}`.trim() : prefix
        };
    }
};

const normalizeRegionCode = regionCode => regionCode === 'GB' ? 'UK' : regionCode;

const ASCII_LETTER_REGEX = /[A-Za-z]/;
const NON_ASCII_REGEX = /[^\x00-\x7F]/;
const EMBY_REGEX = /\bEmby\b/i;
const STANDARD_PREFIX_REGEX = /^([A-Z]{2}) \d{2,}(?=$|[^0-9])/;
const FORMATTED_NODE_CORE_REGEX = /^(?:(?:[\u{1F1E6}-\u{1F1FF}]{2}|🏴‍☠️)\s+)?(?:[A-Z]{2}|EMBY) \d{2,}(?=$|\s)/u;

const createAliasRegionResolver = utils => {
    // 静态别名与完整地区名覆盖不同运行环境。
    const aliases = [];
    const seenAliases = Object.create(null);
    const addAlias = (alias, regionCode) => {
        const cleanAlias = String(alias || '').trim();
        const cleanRegionCode = normalizeRegionCode(String(regionCode || '').trim().toUpperCase());
        if (!cleanAlias || !cleanRegionCode || cleanAlias.toUpperCase() === cleanRegionCode) return;

        const key = `${cleanAlias.toLowerCase()}\u0000${cleanRegionCode}`;
        if (seenAliases[key]) return;
        seenAliases[key] = true;
        aliases.push([cleanAlias, cleanRegionCode]);
    };

    for (let i = 0; i < REGION_ALIASES.length; i++) {
        const cleanAlias = String(REGION_ALIASES[i][0]).trim();
        const cleanRegionCode = normalizeRegionCode(REGION_ALIASES[i][1]);
        const key = `${cleanAlias.toLowerCase()}\u0000${cleanRegionCode}`;
        if (!seenAliases[key]) {
            seenAliases[key] = true;
            aliases.push([cleanAlias, cleanRegionCode]);
        }
    }

    const rows = REGION_NAMES.split('\n');
    for (let i = 0; i < rows.length; i++) {
        const parts = rows[i].split('|');
        const regionCode = parts[0];
        for (let j = 1; j < parts.length; j++) addAlias(parts[j], regionCode);
    }

    // 最早出现、同位置最长的别名优先；稳定排序保留同名别名的原始优先级。
    const aliasRegions = new Map();
    const latinAliases = [];
    const cjkAliases = [];
    const otherAsciiAliases = [];
    aliases.sort((first, second) => second[0].length - first[0].length);
    for (let i = 0; i < aliases.length; i++) {
        const alias = aliases[i][0];
        const regionCode = aliases[i][1];
        const key = alias.toLowerCase();
        if (aliasRegions.has(key)) continue;
        aliasRegions.set(key, regionCode);
        const escaped = utils.escapeRegex(alias);
        if (/^[A-Za-z0-9].*[A-Za-z0-9]$/.test(alias)) {
            latinAliases.push(escaped);
        } else if (NON_ASCII_REGEX.test(alias)) {
            cjkAliases.push(escaped);
        } else {
            otherAsciiAliases.push(escaped);
        }
    }
    const latinAliasRegex = new RegExp(`(^|[^A-Za-z])(${latinAliases.join('|')})(?=$|[^A-Za-z])`, 'i');
    const cjkAliasRegex = new RegExp(`(${cjkAliases.join('|')})`, 'i');
    const otherAsciiAliasRegex = otherAsciiAliases.length ? new RegExp(`(${otherAsciiAliases.join('|')})`, 'i') : null;
    const regionCodeRegex = new RegExp(
        `(^|[^A-Za-z])(${[...ISO_REGION_CODES, 'UK'].join('|')})(?=$|[^A-Za-z])`
    );

    return (name, leadingFlag) => {
        const cleanName = String(name || '');
        let bestIndex = Infinity;
        let bestLength = 0;
        let bestRegion = '';

        const consider = (index, aliasLength, regionCode) => {
            if (index < bestIndex || (index === bestIndex && aliasLength > bestLength)) {
                bestIndex = index;
                bestLength = aliasLength;
                bestRegion = normalizeRegionCode(regionCode);
            }
        };

        const hasAscii = ASCII_LETTER_REGEX.test(cleanName);
        if (hasAscii) {
            const latinMatch = latinAliasRegex.exec(cleanName);
            if (latinMatch) {
                consider(latinMatch.index + latinMatch[1].length, latinMatch[2].length,
                    aliasRegions.get(latinMatch[2].toLowerCase()));
            }
            if (otherAsciiAliasRegex) {
                const asciiMatch = otherAsciiAliasRegex.exec(cleanName);
                if (asciiMatch) {
                    consider(asciiMatch.index, asciiMatch[1].length,
                        aliasRegions.get(asciiMatch[1].toLowerCase()));
                }
            }
        }
        if (NON_ASCII_REGEX.test(cleanName) && bestIndex > 0) {
            const cjkMatch = cjkAliasRegex.exec(cleanName);
            if (cjkMatch) {
                consider(cjkMatch.index, cjkMatch[1].length,
                    aliasRegions.get(cjkMatch[1].toLowerCase()));
            }
        }

        // 国家短码长度固定为 2 且仅在名称前 24 个字符内有效，只需匹配首个命中。
        if (hasAscii && (bestIndex > 0 || bestLength < 2)) {
            const codeMatch = regionCodeRegex.exec(cleanName.slice(0, 27));
            if (codeMatch) {
                const matchIndex = codeMatch.index + codeMatch[1].length;
                if (matchIndex <= 24) {
                    consider(matchIndex, codeMatch[2].length, codeMatch[2]);
                }
            }
        }

        if (bestRegion) return bestRegion;
        return normalizeRegionCode(utils.flagToRegionCode(leadingFlag));
    };
};

let cachedAliasResolver = null;
const resolveRegionCode = (name, leadingFlag) => {
    const cleanName = String(name || '');
    // 标准短码直接识别；首次遇到原始名称时才构建完整别名规则。
    const prefix = STANDARD_PREFIX_REGEX.exec(cleanName);
    if (prefix && regionCodeSet.has(prefix[1])) return normalizeRegionCode(prefix[1]);
    if (!cachedAliasResolver) cachedAliasResolver = createAliasRegionResolver(BUILTIN_UTILS);
    return cachedAliasResolver(cleanName, leadingFlag);
};

const EXPERIMENTAL_REGEX = /实验性|實驗性|experimental/i;
const MULTIPLIER_AFTER_UNIT_REGEX = /(^|[^A-Za-z])[xX]\s*(\d+(?:\.\d+)?)(?=$|[^\d.])/;
const MULTIPLIER_BEFORE_UNIT_REGEX = /(^|[^\d.])(\d+(?:\.\d+)?)\s*(?:[xX]|倍)(?=$|[^A-Za-z])/;
const DEDICATED_IP_REGEX = /\bDIP\b|(?:独享|獨享)\s*IP|\bdedicated\s+IP\b/i;
const RESIDENTIAL_REGEX = /🏠|家[宽寬]|\bresi(?:dential)?\b/i;
const ALPHA_PRO_REGEX = /^alpha\s*pro$/i;
const LINE_LABEL_HINT_REGEX = /peter|oilguy/i;
const LINE_LABEL_REGEX = /(?:^|[^A-Za-z0-9])(Peter|Oilguy)(?=$|[^A-Za-z0-9])/gi;
const AIRPORT_PREFIX_REGEX = /^\[(.+?)]\s+(.+)$/;
const PREFIX_QUALIFIER_REGEX = /^(?:DIP|(?:独享|獨享)\s*IP|Dedicated\s+IP|🏠|家[宽寬]|RESI(?:DENTIAL)?|实验性|實驗性|Experimental|Peter|Oilguy|x\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:x|倍))$/i;

const multiplierOf = name => {
    const text = String(name);
    if (EXPERIMENTAL_REGEX.test(text)) return '0.2x';

    const match = MULTIPLIER_AFTER_UNIT_REGEX.exec(text) || MULTIPLIER_BEFORE_UNIT_REGEX.exec(text);
    if (!match) return '';

    const multiplierValue = Number(match[2]);
    return Number.isFinite(multiplierValue) ? `${multiplierValue}x` : '';
};

const hasDedicatedIp = name => DEDICATED_IP_REGEX.test(String(name));

const hasResidential = (name, airport) => {
    if (RESIDENTIAL_REGEX.test(name)) return true;
    if (airport === '十三人组') return true;
    return ALPHA_PRO_REGEX.test(airport) && name.includes('·');
};

const lineLabelsOf = name => {
    if (!LINE_LABEL_HINT_REGEX.test(name)) return [];
    const labels = [];
    LINE_LABEL_REGEX.lastIndex = 0;
    let match;
    while ((match = LINE_LABEL_REGEX.exec(name)) !== null) {
        const label = match[1].toLowerCase() === 'peter' ? '[Peter]' : '[Oilguy]';
        if (!labels.includes(label)) labels.push(label);
    }
    return labels;
};

const splitAirport = (name, declaredAirport) => {
    const cleanName = name.trim();
    const airport = declaredAirport.trim();
    if (airport) {
        const declaredSuffix = ` - ${airport}`;
        if (cleanName.endsWith(declaredSuffix)) {
            return { airport, coreName: cleanName.slice(0, -declaredSuffix.length).trimEnd() };
        }
        const declaredPrefix = `[${airport}] `;
        if (cleanName.startsWith(declaredPrefix)) {
            return { airport, coreName: cleanName.slice(declaredPrefix.length).trimStart() };
        }
        return { airport, coreName: cleanName };
    }

    const prefix = cleanName.match(AIRPORT_PREFIX_REGEX);
    // 先提取机场名，再识别节点主体；原名开头的属性标签除外。
    if (prefix && !PREFIX_QUALIFIER_REGEX.test(prefix[1].trim())) {
        return { airport: prefix[1].trim(), coreName: prefix[2].trim() };
    }

    const suffixIndex = cleanName.lastIndexOf(' - ');
    if (suffixIndex > 0) {
        const leftCore = cleanName.slice(0, suffixIndex).trimEnd();
        const suffixAirport = cleanName.slice(suffixIndex + 3).trim();
        if (suffixAirport && !PREFIX_QUALIFIER_REGEX.test(suffixAirport) && FORMATTED_NODE_CORE_REGEX.test(leftCore)) {
            return { airport: suffixAirport, coreName: leftCore };
        }
    }

    return { airport: '', coreName: cleanName };
};

const createAirportGroupResolver = airports => {
    const airportNames = new Set(airports);
    return airport => {
        // 仅在原名也存在时合并空格分隔的编号，避免误改本身含数字的机场名。
        const baseAirport = airport.replace(/\s+[1-9]\d*$/, '');
        return airportNames.has(baseAirport) ? baseAirport : airport;
    };
};

function operator(proxies) {
    const utils = BUILTIN_UTILS;
    const regionCodeOf = resolveRegionCode;
    const parsedItems = [];
    const passthroughItems = [];
    const airports = new Set();
    for (let i = 0; i < proxies.length; i++) {
        const proxy = proxies[i];
        if (!proxy || typeof proxy !== 'object' || typeof proxy.name !== 'string') {
            passthroughItems.push({ proxy, originalIndex: i });
            continue;
        }
        const declaredAirport = typeof proxy._subName === 'string' ? proxy._subName : '';
        const { airport, coreName } = splitAirport(proxy.name, declaredAirport);
        airports.add(airport);
        parsedItems.push({ airport, coreName, proxy, originalIndex: i });
    }
    const airportGroupOf = createAirportGroupResolver(airports);
    const airportGroupCache = new Map();
    // Map 按首次出现顺序遍历，分桶即可稳定分组，无需全量排序。
    const airportBuckets = new Map();
    for (let i = 0; i < parsedItems.length; i++) {
        const item = parsedItems[i];
        let airportGroup = airportGroupCache.get(item.airport);
        if (airportGroup === undefined) {
            airportGroup = airportGroupOf(item.airport);
            airportGroupCache.set(item.airport, airportGroup);
        }
        const { flag: leadingFlag, text } = utils.splitLeadingOrInlineFlag(item.coreName);
        const regionCode = EMBY_REGEX.test(text) ? 'EMBY' : regionCodeOf(text, leadingFlag);
        if (!regionCode && !item.airport) {
            passthroughItems.push({ originalIndex: item.originalIndex, proxy: item.proxy });
            continue;
        }

        let regionBuckets = airportBuckets.get(airportGroup);
        if (!regionBuckets) {
            regionBuckets = new Map();
            airportBuckets.set(airportGroup, regionBuckets);
        }
        let items = regionBuckets.get(regionCode);
        if (!items) {
            items = [];
            regionBuckets.set(regionCode, items);
        }
        items.push({ airport: item.airport, coreName: item.coreName, proxy: item.proxy, regionCode });
    }

    const output = [];
    for (const regionBuckets of airportBuckets.values()) {
        for (const items of regionBuckets.values()) {
            for (let index = 0; index < items.length; index++) {
                const item = items[index];
                if (!item.regionCode) {
                    item.proxy.name = `${item.coreName} - ${item.airport}`;
                    output.push(item.proxy);
                    continue;
                }
                const sequence = index < 9 ? `0${index + 1}` : String(index + 1);
                const multiplier = multiplierOf(item.coreName);
                const dedicatedIp = hasDedicatedIp(item.coreName);
                const residential = hasResidential(item.coreName, item.airport);
                const flag = item.regionCode === 'EMBY'
                    ? '🏴‍☠️'
                    : utils.regionCodeToFlag(REGION_FLAG_DISPLAY_OVERRIDES[item.regionCode] || item.regionCode);

                let newName = flag ? `${flag} ${item.regionCode} ${sequence}` : `${item.regionCode} ${sequence}`;
                if (dedicatedIp) newName += ' [DIP]';
                if (residential) newName += ' 🏠';
                if (multiplier) newName += ` [${multiplier}]`;
                const labels = lineLabelsOf(item.coreName);
                for (let j = 0; j < labels.length; j++) newName += ` ${labels[j]}`;
                if (item.airport) newName += ` - ${item.airport}`;

                item.proxy.name = newName;
                output.push(item.proxy);
            }
        }
    }

    // 无效节点与未知地区节点来自不同遍历，按输入顺序合并追加。
    passthroughItems.sort((firstItem, secondItem) => firstItem.originalIndex - secondItem.originalIndex);
    for (let i = 0; i < passthroughItems.length; i++) output.push(passthroughItems[i].proxy);
    return output;
}