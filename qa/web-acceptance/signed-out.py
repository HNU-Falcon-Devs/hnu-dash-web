import json, os, pathlib
from playwright.sync_api import sync_playwright, expect
out = pathlib.Path(os.environ["QA_OUT"])
report = []
with sync_playwright() as p:
    browser = p.chromium.launch()
    print("Chromium", browser.version, flush=True)
    for label, width, height, scheme in [
        ("desktop-light", 1280, 900, "light"),
        ("desktop-dark", 1280, 900, "dark"),
        ("compact-light", 320, 640, "light"),
        ("compact-dark", 360, 640, "dark"),
    ]:
        context = browser.new_context(service_workers="block", viewport={"width": width, "height": height}, color_scheme=scheme)
        # Block browser requests to anything except the ephemeral local app.
        context.route("**/*", lambda route: route.continue_() if route.request.url.startswith("http://127.0.0.1:3100/") else route.abort())
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        stage = "login and error alert"
        try:
            response = page.goto("http://127.0.0.1:3100/login?error=access_denied", wait_until="networkidle")
            assert response and response.ok
            expect(page.get_by_role("heading", name="Sign in")).to_be_visible()
            expect(page.get_by_role("main").get_by_role("alert")).to_contain_text("verified @hnu.edu.ph")
            stage = "keyboard focus"
            button = page.get_by_role("button", name="Continue with Google")
            expect(button).to_be_visible()
            page.keyboard.press("Tab")
            expect(button).to_be_focused()
            stage = "viewport and color scheme"
            actual = page.evaluate("({width:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,scheme:getComputedStyle(document.documentElement).colorScheme,focus:getComputedStyle(document.activeElement).outlineStyle})")
            assert actual["scrollWidth"] <= actual["width"], actual
            assert actual["focus"] != "none", actual
            assert actual["scheme"] == scheme, actual
            stage = "browser exceptions and screenshot"
            assert not errors
            page.screenshot(path=str(out / (label + ".png")), full_page=True, animations="disabled")
            report.append({"scenario":label,"viewport":[width,height],"mode":scheme,"result":"PASS","observed":actual})
            print(json.dumps(report[-1]), flush=True)
        except Exception as exc:
                       report.append({"scenario":label,"result":"FAIL","stage":stage})
        finally:
            (out / "results.json").write_text(json.dumps(report,indent=2))
            context.close()
    browser.close()
assert len(report) == 4 and all(row["result"] == "PASS" for row in report), "signed-out QA incomplete"
