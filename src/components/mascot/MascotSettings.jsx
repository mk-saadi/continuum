import { useActiveSubscription, useViewActive } from "../../context/ViewActivity.jsx";
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import {
    getMascotSettings, subscribeMascotSettings, initializeMascotSettings,
    updateMascotSettings, DEFAULT_MASCOT_SETTINGS,
} from '../../lib/mascotStore.mjs';
import { SettingsCard, SettingsHint, SettingsCheckRow, SettingsButton } from '../settings/SettingsSection';
import { SelectField, SliderField, RadioGroupField } from '../FormControls';
import MascotArtwork from './MascotArtwork';
import { useReducedAnimation } from './FloatingMascot';
import { expressions, label } from './catalog';
import { getMascotActivity, subscribeMascotActivity } from '../../lib/mascotActivity.mjs';

export default function MascotSettings({ active }) {
    active = useViewActive() && active;
    const { settings, error } = useSyncExternalStore(useActiveSubscription(subscribeMascotSettings), getMascotSettings);
    const activity = useSyncExternalStore(useActiveSubscription(subscribeMascotActivity), getMascotActivity);
    const [preview, setPreview] = useState('');
    const [instance, setInstance] = useState(0);
    const reduced = useReducedAnimation(settings.animation);
    useEffect(() => { initializeMascotSettings(); }, []);
    useEffect(() => { if (!active) setPreview(''); }, [active]);
    const change = (key, value) => updateMascotSettings({ [key]: value });
    const checkbox = (key, title) => (
        <SettingsCheckRow className="py-2" label={title} checked={settings[key]}
            onChange={event => change(key, event.target.checked)} />
    );
    const select = (key, title, options) => (
        <SelectField className="py-2" label={title} value={settings[key]}
            onChange={event => change(key, key === 'sleep' ? Number(event.target.value) : event.target.value)}>
            {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </SelectField>
    );
    return (
        <SettingsCard title="Continuum mascot" className="space-y-2">
            {active && (
                <div className="flex flex-col items-center gap-1 pb-3" role="img" aria-label={`Mascot preview: ${label(preview || activity.state)}`}>
                    <div style={{ height: settings.size, width: settings.size, maxWidth: '100%', aspectRatio: '1' }}>
                        <MascotArtwork {...settings} state={preview || activity.state} key={instance} reduced={reduced} />
                    </div>
                    <span className="text-xs text-[var(--text-muted)]">{label(preview || activity.state)}</span>
                </div>
            )}
            {checkbox('enabled', 'Enable mascot')}
            {checkbox('glassSphere', 'Glass sphere')}
            <RadioGroupField className="py-2" label="Sphere and HUD" value={settings.glassMode}
                onChange={event => change('glassMode', event.target.value)}
                options={[{value:'black',label:'Black glass'}, {value:'theme',label:'Follow app theme'}]} />
            <SliderField label="Size" valueLabel={`${settings.size} px`} aria-label="Mascot size"
                min={80} max={240} step={1} value={settings.size}
                onChange={event => change('size', Number(event.target.value))} />
            <RadioGroupField className="py-2" label="Shape" value={settings.shape}
                onChange={event => change('shape', event.target.value)}
                options={[{value:'circle',label:'Circle'}, {value:'pill',label:'Pill'}, {value:'squircle',label:'Squircle'}, {value:'robot',label:'Robot'}, {value:'cloud',label:'Cloud'}, {value:'cat',label:'Cat'}, {value:'bear',label:'Bear'}, {value:'ghost',label:'Ghost'}, {value:'frog',label:'Frog'}, {value:'star',label:'Star'}, {value:'crystal',label:'Crystal'}]} />
            <RadioGroupField className="py-2" label="Particle style" value={settings.particleStyle}
                onChange={event => change('particleStyle', event.target.value)}
                options={[{value:'dot',label:'Dots'}, {value:'asterisk',label:'Asterisks'}, {value:'squircle',label:'Squircles'}, {value:'mixed',label:'Mixed'}]} />
            <SliderField label="Particle count" valueLabel={`≈ ${settings.particleCount}`} aria-label="Mascot particle count"
                min={200} max={2400} step={100} value={settings.particleCount}
                onChange={event => change('particleCount', Number(event.target.value))} />
            <SettingsHint>Density adjusts a complete grid. The actual count varies slightly with shape; eyes hide some particles.</SettingsHint>
            <SliderField label="Curvature & depth" valueLabel={`${settings.depth}%`} aria-label="Mascot depth"
                min={0} max={100} step={5} value={settings.depth}
                onChange={event => change('depth', Number(event.target.value))} />
            <SliderField label="Eye size" valueLabel={`${settings.eyeSize}%`} aria-label="Mascot eye size"
                min={60} max={150} step={5} value={settings.eyeSize}
                onChange={event => change('eyeSize', Number(event.target.value))} />
            {select('shade', 'Expression shade', [['soft', 'Soft'], ['original', 'Original'], ['bright', 'Bright']])}
            <RadioGroupField className="py-2" label="Particle colors" value={settings.colorMode}
                onChange={event => change('colorMode', event.target.value)}
                options={[{value:'expression',label:'Default expression colors'}, {value:'theme',label:'Theme primary'}]} />
            <SettingsHint>Theme primary uses your theme’s accent color for every expression.</SettingsHint>
            {select('animation', 'Animation mode', [['system', 'System'], ['full', 'Full'], ['reduced', 'Reduced']])}
            {select('sleep', 'Sleep after inactivity', [[0, 'Never'], [1, '1 minute'], [5, '5 minutes'], [15, '15 minutes']])}
            {checkbox('locked', 'Lock position')}
            <div className="flex flex-wrap gap-3 py-2">
                <SettingsButton onClick={() => updateMascotSettings({positionMode:DEFAULT_MASCOT_SETTINGS.positionMode,position:DEFAULT_MASCOT_SETTINGS.position,desktopPosition:null})}>Reset position</SettingsButton>
                <SettingsButton onClick={() => updateMascotSettings(DEFAULT_MASCOT_SETTINGS)}>Reset mascot settings</SettingsButton>
            </div>
            <SelectField label="Preview expression" aria-label="Preview expression" value={preview}
                onChange={event => { setPreview(event.target.value); setInstance(value => value + 1); }}>
                <option value="">Live activity</option>
                {expressions.map(state => <option key={state} value={state}>{label(state)}</option>)}
            </SelectField>
            {active && preview && (
                <>
                    <div className="flex gap-3">
                        <SettingsButton onClick={() => setInstance(value => value + 1)}>Replay expression</SettingsButton>
                        <SettingsButton onClick={() => setPreview('')}>End preview</SettingsButton>
                    </div>
                </>
            )}
            <SettingsHint>Eyes follow your cursor. Preview has no effect on task activity. Reduced motion uses a static face.</SettingsHint>
            {error && <p role="alert">Could not save mascot settings: {error}</p>}
        </SettingsCard>
    );
}
