// ISO 4217 currency list: code, name, symbol, decimals.
export const CURRENCIES = [
  ['AED','UAE Dirham','\u062f.\u0625',2],['AFN','Afghani','\u060b',2],['ALL','Lek','L',2],['AMD','Armenian Dram','\u0564\u0580',2],
  ['ANG','Netherlands Antillean Guilder','\u0192',2],['AOA','Kwanza','Kz',2],['ARS','Argentine Peso','$',2],['AUD','Australian Dollar','$',2],
  ['AWG','Aruban Florin','\u0192',2],['AZN','Azerbaijan Manat','\u20bc',2],['BAM','Convertible Mark','KM',2],['BBD','Barbados Dollar','$',2],
  ['BDT','Bangladeshi Taka','\u09f3',2],['BGN','Bulgarian Lev','\u043b\u0432',2],['BHD','Bahraini Dinar','.د.ب',3],
  ['BIF','Burundi Franc','FBu',0],['BMD','Bermudian Dollar','$',2],['BND','Brunei Dollar','$',2],['BOB','Boliviano','Bs.',2],
  ['BRL','Brazilian Real','R$',2],['BSD','Bahamian Dollar','$',2],['BTN','Ngultrum','Nu.',2],['BWP','Pula','P',2],
  ['BYN','Belarusian Ruble','Br',2],['BZD','Belize Dollar','BZ$',2],['CAD','Canadian Dollar','$',2],['CDF','Congolese Franc','FC',2],
  ['CHF','Swiss Franc','CHF',2],['CLP','Chilean Peso','$',0],['CNY','Chinese Yuan','\u00a5',2],['COP','Colombian Peso','$',2],
  ['CRC','Costa Rican Colon','\u20a1',2],['CUP','Cuban Peso','$',2],['CVE','Cape Verde Escudo','$',2],['CZK','Czech Koruna','K\u010d',2],
  ['DJF','Djibouti Franc','Fdj',0],['DKK','Danish Krone','kr',2],['DOP','Dominican Peso','RD$',2],['DZD','Algerian Dinar','da',2],
  ['EGP','Egyptian Pound','\u00a3',2],['ERN','Nakfa','Nfk',2],['ETB','Ethiopian Birr','Br',2],['EUR','Euro','\u20ac',2],
  ['FJD','Fiji Dollar','$',2],['FKP','Falkland Islands Pound','\u00a3',2],['GBP','Pound Sterling','\u00a3',2],
  ['GEL','Lari','\u20be',2],['GHS','Ghana Cedi','\u20b5',2],['GIP','Gibraltar Pound','\u00a3',2],['GMD','Dalasi','D',2],
  ['GNF','Guinean Franc','FG',0],['GTQ','Quetzal','Q',2],['GYD','Guyana Dollar','$',2],['HKD','Hong Kong Dollar','$',2],
  ['HNL','Lempira','L',2],['HTG','Gourde','G',2],['HUF','Forint','Ft',2],['IDR','Rupiah','Rp',2],['ILS','New Israeli Shekel','\u20aa',2],
  ['INR','Indian Rupee','\u20b9',2],['IQD','Iraqi Dinar','\u0639.\u062f',3],['IRR','Iranian Rial','\ufdfc',2],['ISK','Iceland Krona','kr',0],
  ['JMD','Jamaican Dollar','J$',2],['JOD','Jordanian Dinar','\u062f.\u0623',3],['JPY','Japanese Yen','\u00a5',0],['KES','Kenyan Shilling','KSh',2],
  ['KGS','Som','\u043b\u0432',2],['KHR','Riel','\u17db',2],['KMF','Comorian Franc','CF',0],['KPW','North Korean Won','\u20a9',2],
  ['KRW','South Korean Won','\u20a9',0],['KWD','Kuwaiti Dinar','\u062f.\u0643',3],['KYD','Cayman Islands Dollar','$',2],
  ['KZT','Tenge','\u20b8',2],['LAK','Kip','\u20ad',2],['LBP','Lebanese Pound','\u00a3',2],['LKR','Sri Lanka Rupee','Rs',2],
  ['LRD','Liberian Dollar','$',2],['LSL','Loti','M',2],['LYD','Libyan Dinar','\u0644.\u062f',3],['MAD','Moroccan Dirham','DH',2],
  ['MDL','Moldovan Leu','L',2],['MGA','Malagasy Ariary','Ar',2],['MKD','Denar','den',2],['MMK','Kyat','K',2],
  ['MNT','Tugrik','\u20ae',2],['MOP','Pataca','MOP$',2],['MRU','Ouguiya','UM',2],['MUR','Mauritius Rupee','Rs',2],
  ['MVR','Rufiyaa','Rf',2],['MWK','Malawi Kwacha','MK',2],['MXN','Mexican Peso','$',2],['MYR','Malaysian Ringgit','RM',2],
  ['MZN','Mozambique Metical','MT',2],['NAD','Namibia Dollar','$',2],['NGN','Naira','\u20a6',2],['NIO','Cordoba Oro','C$',2],
  ['NOK','Norwegian Krone','kr',2],['NPR','Nepalese Rupee','Rs',2],['NZD','New Zealand Dollar','$',2],['OMR','Rial Omani','\u0631.\u0639.',3],
  ['PAB','Balboa','B/.',2],['PEN','Sol','S/.',2],['PGK','Kina','K',2],['PHP','Philippine Peso','\u20b1',2],
  ['PKR','Pakistan Rupee','Rs',2],['PLN','Zloty','z\u0142',2],['PYG','Guarani','Gs',0],['QAR','Qatari Rial','\u0631.\u0642',2],
  ['RON','Romanian Leu','lei',2],['RSD','Serbian Dinar','\u0414\u0438\u043d.',2],['RUB','Russian Ruble','\u20bd',2],
  ['RWF','Rwanda Franc','RF',0],['SAR','Saudi Riyal','\u0631.\u0633',2],['SBD','Solomon Islands Dollar','$',2],
  ['SCR','Seychelles Rupee','Rs',2],['SDG','Sudanese Pound','\u00a3',2],['SEK','Swedish Krona','kr',2],['SGD','Singapore Dollar','$',2],
  ['SHP','Saint Helena Pound','\u00a3',2],['SLE','Leone','Le',2],['SLL','Leone','Le',2],['SOS','Somali Shilling','S',2],
  ['SRD','Surinam Dollar','$',2],['SSP','South Sudanese Pound','\u00a3',2],['STN','Dobra','Db',2],['SVC','El Salvador Colon','$',2],
  ['SYP','Syrian Pound','\u00a3',2],['SZL','Lilangeni','E',2],['THB','Baht','\u0e3f',2],['TJS','Somoni','SM',2],
  ['TMT','Turkmenistan New Manat','T',2],['TND','Tunisian Dinar','\u062f.\u062a',3],['TOP','Pa\u02bbanga','T$',2],
  ['TRY','Turkish Lira','\u20ba',2],['TTD','Trinidad and Tobago Dollar','TT$',2],['TWD','New Taiwan Dollar','NT$',2],
  ['TZS','Tanzanian Shilling','TSh',2],['UAH','Hryvnia','\u20b4',2],['UGX','Uganda Shilling','USh',0],
  ['USD','US Dollar','$',2],['UYU','Peso Uruguayo','$U',2],['UZS','Uzbekistan Sum','so\u02bbm',2],
  ['VES','Bolivar Soberano','Bs.',2],['VND','Dong','\u20ab',0],['VUV','Vatu','VT',0],['WST','Tala','WS$',2],
  ['XAF','CFA Franc BEAC','FCFA',0],['XCD','East Caribbean Dollar','$',2],['XOF','CFA Franc BCEAO','CFA',0],
  ['XPF','CFP Franc','\u20a3',0],['YER','Yemeni Rial','\ufdfc',2],['ZAR','Rand','R',2],['ZMW','Zambian Kwacha','ZK',2],
  ['ZWL','Zimbabwe Dollar','Z$',2],
];

export function currencyInfo(code) {
  return CURRENCIES.find((c) => c[0] === code) || [code, code, code, 2];
}

export function currencyDecimals(code) {
  return currencyInfo(code)[3];
}

export function roundForCurrency(amount, code) {
  const d = currencyDecimals(code);
  const f = Math.pow(10, d);
  return Math.round(amount * f) / f;
}

// Fallback FX rates (base USD). Updated manually as last resort.
export const FALLBACK_RATES_USD = {
  BDT: 110.5, EUR: 0.92, GBP: 0.79, INR: 83.1, JPY: 149.5, CNY: 7.24, AUD: 1.53,
  CAD: 1.36, CHF: 0.88, SGD: 1.34, MYR: 4.72, THB: 35.8, PKR: 278.5, NPR: 133.3,
  LKR: 323.0, USD: 1,
};

export function convert(amount, from, to, rates) {
  // rates: object mapping currency -> rate relative to base (rates base currency has rate 1)
  // We store rates relative to a base. Convert via base.
  if (from === to) return amount;
  const rFrom = (rates && rates[from]) || (from === (rates && rates.__base) ? 1 : null);
  const rTo = (rates && rates[to]) || (to === (rates && rates.__base) ? 1 : null);
  if (!rFrom || !rTo) return amount;
  return (amount / rFrom) * rTo;
}
