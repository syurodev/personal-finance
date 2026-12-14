import { PagesController } from './pages.controller.js';

describe('PagesController', () => {
  const controller = new PagesController();

  it('hides and disables the name field on the initial sign-in page', () => {
    const html = controller.login();
    const css = controller.style();
    const js = controller.loginScript();

    expect(css).toContain('[hidden] { display: none !important; }');
    expect(html).toContain('<label id="name-field" hidden>Tên <input name="name" autocomplete="name" disabled /></label>');
    expect(js).toContain('nameInput.disabled = !signUp;');
  });
});
