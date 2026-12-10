import { App, Modal, Notice, Setting } from 'obsidian';
import { t } from './i18n';
import { isValidDay } from './days';

/** Asks for one day (YYYY-MM-DD). */
export class DateModal extends Modal {
	private value: string;

	constructor(app: App, initial: string, private onSubmit: (day: string) => void) {
		super(app);
		this.value = initial;
	}

	onOpen(): void {
		this.setTitle(t('Write which day?', '要写哪一天的日记？', 'どの日のノートに書き込みますか？'));
		const submit = () => {
			if (!isValidDay(this.value)) {
				new Notice(t('Type a date like 2026-03-10.', '请输入日期，例如 2026-03-10。', '2026-03-10 の形式で日付を入力してください。'));
				return;
			}
			this.close();
			this.onSubmit(this.value);
		};
		new Setting(this.contentEl).setName(t('Day', '日期', '日付')).addText(t => {
			t.setPlaceholder('2026-03-10').setValue(this.value).onChange(v => { this.value = v.trim(); });
			t.inputEl.addEventListener('keydown', e => {
				// Safari sends the Enter that confirms an IME candidate as keyCode 229 with isComposing false.
				if (e.isComposing || e.key === 'Process' || Reflect.get(e, 'keyCode') === 229) return;
				if (e.key === 'Enter') submit();
			});
		});
		new Setting(this.contentEl).setClass('said-today-footer')
			.addButton(b => b.setButtonText(t('Cancel', '取消', 'キャンセル')).onClick(() => this.close()))
			.addButton(b => b.setCta().setButtonText(t('Collect', '读取记录', '記録を読み込む')).onClick(submit));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
