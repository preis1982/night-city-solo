"""Regenerate content/core/{tables,oracles}/opse.yaml from One Page Solo Engine v1.6 (CC-BY-SA 4.0)."""
import yaml, pathlib
root = pathlib.Path(__file__).resolve().parent.parent / 'content' / 'core'
ranks = ['2','3','4','5','6','7','8','9','10','J','Q','K','A']

def card(id, name, cat, words, desc=None):
    t = {'id': id, 'name': name, 'category': cat, 'roll': 'card', 'entries': [{'rank': r, 'text': w} for r, w in zip(ranks, words)]}
    if desc: t['description'] = desc
    return t

def d6(id, name, cat, items, desc=None):
    t = {'id': id, 'name': name, 'category': cat, 'roll': 'd6', 'entries': []}
    if desc: t['description'] = desc
    n = 1
    for x in items:
        if isinstance(x, tuple):
            t['entries'].append({'range': list(x[0]), 'text': x[1]}); n = x[0][1] + 1
        else:
            t['entries'].append({'range': n, 'text': x}); n += 1
    return t

def combo(id, name, cat, text):
    return {'id': id, 'name': name, 'category': cat, 'roll': 'd6', 'entries': [{'range': [1, 6], 'text': text}]}

tables = [
    card('opse.action-focus', 'Action Focus', 'focus', 'Seek Oppose Communicate Move Harm Create Reveal Command Take Protect Assist Transform Deceive'.split(), 'What does it do?'),
    card('opse.detail-focus', 'Detail Focus', 'focus', 'Small Large Old New Mundane Simple Complex Unsavory Specialized Unexpected Exotic Dignified Unique'.split(), 'What kind of thing is it?'),
    card('opse.topic-focus', 'Topic Focus', 'focus', ['Current Need','Allies','Community','History','Future Plans','Enemies','Knowledge','Rumors','A Plot Arc','Recent Events','Equipment','A Faction','The PCs'], 'What is this about?'),
    d6('opse.scene-complication', 'Scene Complication', 'scene', ['Hostile forces oppose you','An obstacle blocks your way','Wouldn’t it suck if…','An NPC acts suddenly','All is not as it seems','Things actually go as planned']),
    d6('opse.altered-scene', 'Altered Scene', 'scene', ['A major detail of the scene is enhanced or somehow worse','The environment is different','Unexpected NPCs are present','Add a Scene Complication: {{table:opse.scene-complication}}','Add a Pacing Move: {{table:opse.pacing-move}}','Add a Random Event: {{table:opse.random-event}}']),
    d6('opse.pacing-move', 'Pacing Move', 'gm', ['Foreshadow Trouble','Reveal a New Detail','An NPC Takes Action','Advance a Threat','Advance a Plot','Add a Random Event to the scene: {{table:opse.random-event}}']),
    d6('opse.failure-move', 'Failure Move', 'gm', ['Cause Harm','Put Someone in a Spot','Offer a Choice','Advance a Threat','Reveal an Unwelcome Truth','Foreshadow Trouble']),
    combo('opse.random-event', 'Random Event', 'gm', '{{table:opse.action-focus}} involving {{table:opse.topic-focus}}'),
    d6('opse.how', 'Oracle (How)', 'oracle', ['Surprisingly lacking','Less than expected',((3,4),'About average'),'More than expected','Extraordinary']),
    d6('opse.plot-objective', 'Plot Hook: Objective', 'plot', ['Eliminate a threat','Learn the truth','Recover something valuable','Escort or deliver to safety','Restore something broken','Save an ally in peril']),
    d6('opse.plot-adversary', 'Plot Hook: Adversaries', 'plot', ['A powerful organization','Outlaws','Guardians','Local inhabitants','Enemy horde or force','A new or recurring villain']),
    d6('opse.plot-reward', 'Plot Hook: Rewards', 'plot', [((1,2),'Money or valuables'),'Knowledge and secrets','Support of an ally','Advance a plot arc','A unique item of power']),
    combo('opse.plot-hook', 'Plot Hook', 'plot', 'Objective: {{table:opse.plot-objective}} · Adversary: {{table:opse.plot-adversary}} · Reward: {{table:opse.plot-reward}}'),
    card('opse.npc-identity', 'NPC Identity', 'npc', ['Outlaw','Drifter','Tradesman','Commoner','Soldier','Merchant','Specialist','Entertainer','Adherent','Leader','Mystic','Adventurer','Lord'], 'Generic identity; read it through a cyberpunk lens.'),
    card('opse.npc-goal', 'NPC Goal', 'npc', ['Obtain','Learn','Harm','Restore','Find','Travel','Protect','Enrich Self','Avenge','Fulfill Duty','Escape','Create','Serve']),
    d6('opse.npc-feature', 'NPC Notable Feature', 'npc', ['Unremarkable','Notable nature','Obvious physical trait','Quirk or mannerism','Unusual equipment','Unexpected age or origin']),
    combo('opse.npc', 'NPC Generator', 'npc', '{{table:opse.npc-identity}} who wants to {{table:opse.npc-goal}}. Feature: {{table:opse.npc-feature}} ({{table:opse.detail-focus}}). Attitude: {{table:opse.how}}. Talks about: {{table:opse.topic-focus}}'),
    d6('opse.location', 'Location', 'crawl', ['Typical area','Transitional area','Living area or meeting place','Working or utility area','Area with a special feature','Location for a specialized purpose']),
    d6('opse.encounter', 'Encounter', 'crawl', [((1,2),'None'),((3,4),'Hostile enemies'),'An obstacle blocks the way','Unique NPC or adversary']),
    d6('opse.object', 'Object', 'crawl', [((1,2),'Nothing, or mundane objects'),'An interesting item or clue','A useful tool, key, or device','Something valuable','Rare or special item']),
    d6('opse.exits', 'Total Exits', 'crawl', [((1,2),'Dead end'),((3,4),'1 additional exit'),((5,6),'2 additional exits')]),
    combo('opse.crawl-area', 'Building Crawl: New Area', 'crawl', '{{table:opse.location}} · Encounter: {{table:opse.encounter}} · Object: {{table:opse.object}} · Exits: {{table:opse.exits}}'),
]
yaml.safe_dump({'tables': tables}, open(root / 'tables' / 'opse.yaml', 'w'), sort_keys=False, allow_unicode=True, width=200)

oracle = {
    'id': 'opse.yesno', 'name': 'OPSE Yes/No', 'description': 'Answer die vs threshold; modifier die adds but…/and….', 'dice': 'd6',
    'likelihoods': [
        {'id': i, 'label': l, 'outcomes': [
            {'range': [1, t - 1], 'result': 'No', 'answer': 'no'},
            {'range': [t, 6], 'result': 'Yes', 'answer': 'yes'}]}
        for i, l, t in [('likely', 'Likely', 3), ('even', 'Even', 4), ('unlikely', 'Unlikely', 5)]],
    'modifier': {'dice': 'd6', 'outcomes': [{'range': [1, 1], 'text': 'but…'}, {'range': [2, 5], 'text': None}, {'range': [6, 6], 'text': 'and…'}]},
}
yaml.safe_dump({'oracles': [oracle]}, open(root / 'oracles' / 'opse.yaml', 'w'), sort_keys=False, allow_unicode=True)
print('wrote', len(tables), 'tables + 1 oracle')
