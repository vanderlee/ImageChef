export default {
  extends: ['stylelint-config-recommended'],
  ignoreFiles: ['public/vendor/**'],
  rules: {
    // Component rules often follow generic rules without overriding the same properties.
    'no-descending-specificity': null,
  },
};
