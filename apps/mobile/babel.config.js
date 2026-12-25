/** Each icon from its own file: the package's main file would bring all of them into the app. */
const icons = ({ types: t }) => ({
  visitor: {
    ImportDeclaration(path) {
      if (path.node.source.value !== 'lucide-react-native' || path.node.importKind === 'type') return;
      const kebab = (name) => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([a-zA-Z])(\d)/g, '$1-$2').toLowerCase();
      path.replaceWithMultiple(
        path.node.specifiers
          .filter((s) => s.importKind !== 'type')
          .map((s) => t.importDeclaration([t.importDefaultSpecifier(s.local)], t.stringLiteral(`lucide-react-native/icons/${kebab(s.imported.name)}`))),
      );
    },
  },
});

module.exports = (api) => {
  api.cache(true);
  return { presets: ['babel-preset-expo'], plugins: [icons] };
};
