import React, { useId } from "react";
import { LuSparkles } from "react-icons/lu";
import useAppearance from "../../hooks/useAppearance";
import { RadioField } from "../FormControls";
import { SettingsCard } from "./SettingsSection";

const styles = [
	{ value: "flat", label: "Flat", hint: "Simple surfaces" },
	{ value: "neumorphism", label: "Neumorphism", hint: "Soft sculpted surfaces" },
	{ value: "skeu", label: "Skeu", hint: "Satin & texture" },
];

export default function AppearanceSettings() {
	const [appearance, setAppearance] = useAppearance();
	const name = useId();
	return (
		<SettingsCard icon={LuSparkles} title="Visual effects">
			<fieldset>
				<legend className="mb-2 text-xs font-medium">UI design style</legend>
				<div className="grid grid-cols-1 min-[760px]:grid-cols-3 gap-2">
					{styles.map(({ value, label, hint }) => (
                        <RadioField className="appearance-style-choice" key={value} name={name} value={value} label={label} hint={hint}
                            checked={appearance === value} onChange={() => setAppearance(value)} />
					))}
				</div>
			</fieldset>
		</SettingsCard>
	);
}
