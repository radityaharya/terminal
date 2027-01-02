use gpui_kit::*;

struct Probe {
    count: usize,
}

impl Render for Probe {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .id("probe")
            .size_full()
            .p_8()
            .bg(rgb(0x12110e))
            .text_color(rgb(0xc9f25d))
            .on_click(cx.listener(|this, _, _, cx| {
                this.count += 1;
                cx.notify();
            }))
            .child(format!("first {}", self.count))
    }
}

fn main() {
    env_logger::init();
    gpui_kit::application().run(|cx| {
        gpui_kit::init(cx);
        let options = WindowOptions { app_id: Some("app.terminal.gpui".into()), ..Default::default() };
        gpui_kit::open_window(options, cx, |_, cx| cx.new(|_| Probe { count: 7 })).detach_and_log_err(cx);
    });
}
