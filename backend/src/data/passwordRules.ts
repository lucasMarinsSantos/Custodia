// Regras de senha por domínio (G-07, RF 21), no formato `password-rules` do projeto aberto
// apple/password-manager-resources (quirks/password-rules.json). Retrato curado; atualizado por
// `npm run domains:update`. A versão sobe quando alguma regra muda.

export const PASSWORD_RULES_VERSION = 20261127;

export const PASSWORD_RULES: Record<string, string> = {
  'apple.com': 'minlength: 8; maxlength: 63; required: lower; required: upper; required: digit; allowed: ascii-printable;',
  'icloud.com': 'minlength: 8; maxlength: 63; required: lower; required: upper; required: digit; allowed: ascii-printable;',
  'live.com': 'minlength: 8; maxlength: 27; required: lower; required: upper; required: digit; allowed: [-@_#!&$`%*+()./,;~:{}|?>=<^\'[]];',
  'microsoft.com': 'minlength: 8; maxlength: 27; required: lower; required: upper; required: digit; allowed: [-@_#!&$`%*+()./,;~:{}|?>=<^\'[]];',
  'bankofamerica.com': 'minlength: 8; maxlength: 20; max-consecutive: 3; required: lower; required: upper; required: digit; allowed: [-@#*()+={}/?~;,._];',
  'paypal.com': 'minlength: 8; maxlength: 20; max-consecutive: 3; required: lower, upper; required: digit, [!@#$%^&*()];',
  'itau.com.br': 'minlength: 6; maxlength: 6; required: digit;',
  'caixa.gov.br': 'minlength: 8; maxlength: 8; required: lower, upper; required: digit;',
  'bb.com.br': 'minlength: 8; maxlength: 8; required: digit;',
  'netflix.com': 'minlength: 4; maxlength: 60; required: lower, upper, digit; allowed: ascii-printable;',
  'twitter.com': 'minlength: 8; allowed: ascii-printable;',
  'github.com': 'minlength: 15; allowed: ascii-printable;',
};
