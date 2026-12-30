import React, { useId, useEffect, useState } from "react";
import { LuSparkles } from "react-icons/lu";
import useAppearance from "../../hooks/useAppearance";
import { RadioField, CheckboxField } from "../FormControls";
import { SettingsCard } from "./SettingsSection";

const styles = [
	{ value: "flat", label: "Flat", hint: "Simple surfaces" },
	{ value: "skeu", label: "Skeu", hint: "Satin & texture" },
];

export default function AppearanceSettings() {
	const [appearance, setAppearance] = useAppearance();
	const name = useId();
    const [prefs,setPrefs] = useState(null);
    const [error,setError] = useState('');
    const companion = window.desktopCompanion;
    useEffect(() => {
      if (companion?.preferences) companion.preferences().then(setPrefs).catch(e=>setError(e.message));
    },[companion]);
	return (
		<SettingsCard icon={LuSparkles} title="Visual effects">
			<fieldset>
				<legend className="mb-2 text-xs font-medium">UI design style</legend>
				<div className="grid grid-cols-1 min-[760px]:grid-cols-2 gap-2">
					{styles.map(({ value, label, hint }) => (
                        <RadioField className="appearance-style-choice" key={value} name={name} value={value} label={label} hint={hint}
                            checked={appearance === value} onChange={() => setAppearance(value)} />
					))}
				</div>
			</fieldset>
		  {prefs && <fieldset className="space-y-2">
              <legend className="text-xs font-semibold mb-2">Floating window</legend>
              {['privacy','restore'].map(key => <CheckboxField key={key} checked={prefs[key]}
                label={key === 'privacy' ? 'Hide messages in the floating window' : 'Restore floating window on startup'}
                onChange={event => companion.preferences({[key]:event.target.checked}).then(setPrefs).catch(e=>setError(e.message))}/>)}
            </fieldset>}
            {error && <p role="alert">{error}</p>}
        </SettingsCard>
	);
}
