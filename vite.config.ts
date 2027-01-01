import { defineConfig } from 'vite';

// 静的ホスティング(GitHub Pages等)でも動くよう相対パス基準にする
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1320,
    // 起動するときに要る物は、1つのファイルにまとめる。任せると、地質や季節の図など、あとから読み込む物と共通の部品が、細かいファイルに分かれる
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'main', tags: ['$initial'] }] } } },
  },
});
