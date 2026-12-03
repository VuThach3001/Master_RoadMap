from pathlib import Path
import sys
ROOT=Path(__file__).resolve().parent

import pandas as pd
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
RESULT=ROOT/'ket_qua_mo_phong'
d=pd.read_csv(RESULT/'response_traces.csv')
plt.rcParams.update({'font.size':12,'axes.labelsize':13,'axes.titlesize':14})
fig,ax=plt.subplots(figsize=(8,4.2),layout='constrained')
for (label,g),color in zip(d.groupby('design',sort=False),['#2B6CB0','#E38B2C','#27845E','#C44747']):
    ax.plot(g.time_s,g.omega_rad_s,label=label,lw=1.8,color=color)
ax.axhline(1,color='#444444',ls='--',lw=1,label='Reference')
ax.set(xlabel='Time (s)',ylabel='Speed (rad/s)',title='Physically verified speed responses',xlim=(0,5),ylim=(0,1.08))
ax.grid(alpha=.22);ax.legend(loc='lower right',ncol=2,fontsize=11)
fig.savefig(RESULT/'09_speed_responses.png',dpi=300)
plt.close(fig)
print(RESULT/'09_speed_responses.png')
