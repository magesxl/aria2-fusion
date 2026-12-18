// 构建期把组件里的 template 字符串编译成 render 函数：
// MV3 的 CSP 禁止 eval / new Function，Vue 运行时编译器无法在扩展页面里工作。
import { compile } from '@vue/compiler-dom';

export function vueTemplatePlugin() {
  return {
    name: 'vue-template',
    setup(build) {
      build.onLoad({ filter: /src[\\/]popup[\\/][^\\/]+\.js$/ }, async args => {
        let source = await Bun.file(args.path).text();
        const marker = 'template: `';
        const start = source.lastIndexOf(marker);
        if (start < 0) return { contents: source, loader: 'js' };
        const contentStart = start + marker.length;
        const end = source.indexOf('`', contentStart);
        if (end < 0) throw new Error('unterminated template in ' + args.path);

        const template = source.slice(contentStart, end);
        const { code } = compile(template, {
          mode: 'module',
          prefixIdentifiers: true,
          onError(error) {
            throw new Error(args.path + ': ' + error.message);
          }
        });
        const importLine = code.match(/^import \{([^}]+)\} from "vue"\n/);
        const helpers = importLine ? importLine[1].trim() : '';
        const body = code.slice(importLine ? importLine[0].length : 0)
          .replace(/^export function render/m, 'function render');
        const replacement = 'render: (function () {\n' + body + '\nreturn render;\n})()';

        source = (helpers ? `import { ${helpers} } from 'vue';\n` : '') +
          source.slice(0, start) + replacement + source.slice(end + 1);
        return { contents: source, loader: 'js' };
      });
    }
  };
}
