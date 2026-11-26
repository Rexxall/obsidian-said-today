import { App, Modal, Notice, Setting } from 'obsidian';
import { isValidDay } from './days';

/** Asks for one day (YYYY-MM-DD). */
export class DateModal extends Modal {
	private value: string;

	constructor(app: App, initial: string, private onSubmit: (day: string) => void) {
		super(app);
		this.value = initial;
	}

	onOpen(): void {
		this.setTitle('Write which day?');
		const submit = () => {
			if (!isValidDay(this.value)) {
				new Notice('Type a date like 2026-03-10.');
				return;
			}
			this.close();
			this.onSubmit(this.value);
		};
		new Setting(this.contentEl).setName('Day').addText(t => {
			t.setPlaceholder('2026-03-10').setValue(this.value).onChange(v => { this.value = v.trim(); });
			t.inputEl.addEventListener('keydown', e => {
				// Safari sends the Enter that confirms an IME candidate as keyCode 229 with isComposing false.
				if (e.isComposing || e.key === 'Process' || Reflect.get(e, 'keyCode') === 229) return;
				if (e.key === 'Enter') submit();
			});
		});
		new Setting(this.contentEl).setClass('said-today-footer')
			.addButton(b => b.setButtonText('Cancel').onClick(() => this.close()))
			.addButton(b => b.setCta().setButtonText('Collect').onClick(submit));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
