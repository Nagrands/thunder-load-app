export default {
  customSyntax: "postcss-scss",
  rules: {
    "block-no-empty": true,
    "declaration-block-no-duplicate-properties": [
      true,
      {
        ignore: ["consecutive-duplicates-with-different-syntaxes"],
      },
    ],
    "declaration-block-no-duplicate-custom-properties": true,
    "no-duplicate-selectors": true,
    "keyframe-block-no-duplicate-selectors": true,
  },
};
