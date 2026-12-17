// UI half: a plain ES module the browser imports. It cannot `import "vue"`, so it gets Vue from `api.vue`.
export default {
  id: "hello",
  activate(api) {
    const { h, ref, onBeforeUnmount, defineComponent } = api.vue;
    const Panel = defineComponent({
      setup() {
        const text = ref("(not greeted yet)");
        const off = api.on("greeting", (d) => (text.value = d.text));
        onBeforeUnmount(off);
        return () =>
          h("div", { class: "p-4 text-sm" }, [
            h("button", { class: "rounded border px-3 py-1", onClick: () => api.send("greet", { name: "Maalem" }) }, "Say hello"),
            h("p", { class: "mt-3" }, text.value),
          ]);
      },
    });
    api.previewTab({ id: "hello", label: "Hello", component: Panel, order: 90 });
  },
};
